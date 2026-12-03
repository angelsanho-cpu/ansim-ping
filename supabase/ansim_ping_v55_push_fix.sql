-- ============================================================
-- 안심핑 v5.5 — 푸시 알림이 실제로 울리게 고치는 SQL (v50_push 다음에 실행)
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 실행 순서: v4_rls → v41_patch → v41_purge_cleanup → v46_retention_metrics
--            → v47_touch_purge → v48_keys_clock → v50_push → **이 파일** (마지막)
-- 작성: 2026-12-03 · 대상: app.js v5.5 (v=72)
-- ============================================================
--
-- ■ v50_push 그대로면 알림이 한 번도 울리지 않습니다 (PostgreSQL 16 재현)
--   ① 구독 저장 함수가 항상 실패
--      ansim_push_subscribe 본문이 매개변수 p_p256dh 대신 p256dh 를 써서
--      실행할 때마다  ERROR: column "p256dh" does not exist  → 어떤 기기도 구독 저장 불가.
--      (앱 v5.4 는 또 'p256dh' 이름으로 보내 PostgREST 가 함수를 찾지 못함(404) → v5.5 앱에서 함께 수정)
--   ② 미복용 리마인드가 첫 설정 이후 사라짐
--      ansim_push_due 는 '가장 마지막 config 기록 1건'만 봅니다. 그런데 앱은 설정을 조각으로도 저장합니다
--      (열쇠 발급 {tokens}, 어르신 약포지 {pouch}, 동의·약국 정보 등). 조각 기록이 하나라도 뒤에 오면
--      slots·alarm 이 비어 '약 칸 꺼짐'으로 판단 → 리마인드 0건.
--      → 앱(applyOp)과 같은 방식으로, 칸·항목마다 그 값을 가진 가장 최근 기록을 골라 합칩니다.
--   ③ 격일·주 1회 약도 매일 리마인드 → 앱과 같은 복용일 계산(slotApplies)을 넣었습니다.
--   ④ 체크했다가 취소(v:false)한 약도 '먹음'으로 봄 → 그 칸의 가장 최근 기록(시각 순)으로 판단.
--   ⑤ '8:00'처럼 한 자리 시각을 무시 → 앱과 같이 H:MM 도 받습니다.
--
-- ■ 권한 정리 (Supabase 기본 권한 대비)
--   Supabase 는 public 스키마 함수에 anon·authenticated·service_role 실행 권한을 기본으로 붙입니다.
--   'revoke … from public' 만으로는 그 권한이 남으므로, 내부용 함수는 anon·authenticated 에서 명시적으로
--   회수하고 Edge Function(service_role)에는 명시적으로 부여합니다.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 구독 저장 — 매개변수 이름 바로잡기 (p_p256dh)
-- ------------------------------------------------------------
create or replace function public.ansim_push_subscribe(
  p_room     text,
  p_token    text,
  p_role     text,
  p_endpoint text,
  p_p256dh   text,
  p_auth     text,
  p_ua       text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_cnt  integer;
  v_id   bigint;
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  if p_role is null or p_role not in ('senior', 'caregiver', 'family') then
    raise exception 'bad role' using errcode = '22023';
  end if;
  if p_role <> v_role then
    raise exception 'role mismatch' using errcode = '42501';
  end if;

  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 800 then
    raise exception 'bad endpoint' using errcode = '22023';
  end if;
  if p_p256dh is null or p_p256dh !~ '^[A-Za-z0-9_-]{40,200}$' then
    raise exception 'bad p256dh' using errcode = '22023';
  end if;
  if p_auth is null or p_auth !~ '^[A-Za-z0-9_-]{8,100}$' then
    raise exception 'bad auth' using errcode = '22023';
  end if;

  select count(*) into v_cnt
    from public.ansim_push_subs s
   where s.room_id = p_room and s.role = p_role and s.endpoint <> p_endpoint;
  if v_cnt >= 5 then
    raise exception 'too many devices' using errcode = '22023';
  end if;

  insert into public.ansim_push_subs (room_id, role, endpoint, p256dh, auth, ua)
  values (p_room, p_role, p_endpoint, p_p256dh, p_auth, left(coalesce(p_ua, ''), 300))
  on conflict (room_id, endpoint) do update
     set role       = excluded.role,
         p256dh     = excluded.p256dh,
         auth       = excluded.auth,
         ua         = excluded.ua,
         updated_at = now(),
         fail_count = 0
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

revoke all on function public.ansim_push_subscribe(text, text, text, text, text, text, text) from public;
grant execute on function public.ansim_push_subscribe(text, text, text, text, text, text, text) to anon, authenticated;

-- ------------------------------------------------------------
-- [2] 설정값 하나 읽기 — 그 값을 가진 가장 최근 config 기록 (앱 applyOp 와 같은 합치기)
--     방 초기화(purge) 뒤에는 앱이 전체 설정을 다시 올리므로 '가장 최근'이 곧 초기화 후 값입니다.
-- ------------------------------------------------------------
create or replace function public.ansim_cfg_at(p_room text, p_path text[])
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select o.op #> (array['v'] || p_path)
    from public.ansim_ping_ops o
   where o.room = p_room
     and o.op ->> 'k' = 'config'
     and (o.op #> (array['v'] || p_path)) is not null
     and jsonb_typeof(o.op #> (array['v'] || p_path)) <> 'null'
   order by o.seq desc
   limit 1;
$$;

-- ------------------------------------------------------------
-- [3] 크론 — 약 시각이 지났는데 오늘 그 칸 기록이 없는 방 (service_role 전용)
-- ------------------------------------------------------------
create or replace function public.ansim_push_due(
  p_grace_min  integer default 15,
  p_window_min integer default 180
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_now   timestamptz := now();
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_grace integer := greatest(0, least(coalesce(p_grace_min, 15), 720));
  v_win   integer := greatest(5, least(coalesce(p_window_min, 180), 720));
  v_out   jsonb;
begin
  delete from public.ansim_push_sent where day < (v_today - 30);

  with rooms as (
    -- 가족 구독이 있는 방만 (그 밖의 방은 계산하지 않음)
    select distinct p.room_id as room
      from public.ansim_push_subs p
     where p.role = 'family'
  ),
  slot_def (sid, label, ord, def_on, def_alarm, def_time) as (
    values ('fast',   '아침 공복 약', 0, false, false, '06:30'),
           ('am',     '아침 약',      1, true,  true,  '08:00'),
           ('lunch',  '점심 약',      2, true,  true,  '12:30'),
           ('dinner', '저녁 약',      3, true,  true,  '19:00'),
           ('bed',    '취침 전 약',   4, true,  true,  '21:00')
  ),
  raw as (
    select r.room, s.sid, s.label, s.ord,
           coalesce((public.ansim_cfg_at(r.room, array['slots', s.sid, 'on']))::text::boolean, s.def_on)       as slot_on,
           coalesce((public.ansim_cfg_at(r.room, array['alarm', s.sid, 'on']))::text::boolean, s.def_alarm)    as alarm_on,
           coalesce(public.ansim_cfg_at(r.room, array['alarm', s.sid, 'time']) #>> '{}', s.def_time)           as hm,
           coalesce(public.ansim_cfg_at(r.room, array['slots', s.sid, 'cycle']) #>> '{}', 'daily')             as cycle,
           coalesce(public.ansim_cfg_at(r.room, array['slots', s.sid, 'dow']), '[1]'::jsonb)                   as dow,
           coalesce(public.ansim_cfg_at(r.room, array['slots', s.sid, 'anchor']) #>> '{}', '')                 as anchor,
           coalesce(public.ansim_cfg_at(r.room, array['elder']) #>> '{}', '')                                   as elder,
           coalesce((public.ansim_cfg_at(r.room, array['push', 'noname']))::text::boolean, false)              as noname
      from rooms r
     cross join slot_def s
  ),
  cand as (
    select raw.*,
           -- 앱 slotHM 과 같이 'H:MM'·'HH:MM' 모두 받음, 아니면 기본 시각
           (v_today + (case when raw.hm ~ '^[0-9]{1,2}:[0-9]{2}$'
                             and split_part(raw.hm, ':', 1)::int between 0 and 23
                             and split_part(raw.hm, ':', 2)::int between 0 and 59
                            then raw.hm::time end)) at time zone 'Asia/Seoul' as due_at
      from raw
     where raw.slot_on and raw.alarm_on
       -- 앱 slotApplies 와 같은 복용일 판단
       and (
         raw.cycle not in ('every2', 'weekly')
         or (raw.cycle = 'weekly'
             and (case when jsonb_typeof(raw.dow) = 'array' and jsonb_array_length(raw.dow) > 0
                       then raw.dow else '[1]'::jsonb end) @> to_jsonb(extract(dow from v_today)::int))
         or (raw.cycle = 'every2'
             and (raw.anchor !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                  or ((v_today - raw.anchor::date) % 2 + 2) % 2 = 0))
       )
  ),
  due as (
    select * from cand
     where due_at is not null
       and due_at <= v_now - make_interval(mins => v_grace)
       and due_at >= v_now - make_interval(mins => v_win)
       -- 그 칸의 오늘 '가장 최근' 기록이 먹음(true)·못 먹음(skip)이면 보내지 않음 (취소는 미기록으로)
       and coalesce((
         select o.op ->> 'v'
           from public.ansim_ping_ops o
          where o.room = cand.room
            and o.op ->> 'k' = 'slot'
            and o.op ->> 'date' = v_today::text
            and o.op ->> 'slot' = cand.sid
          order by (case when (o.op ->> 't') ~ '^[0-9]{1,15}$' then (o.op ->> 't')::bigint else 0 end) desc,
                   o.seq desc
          limit 1
       ), '') not in ('true', 'skip')
  ),
  ins as (
    insert into public.ansim_push_sent (room_id, day, slot)
    select d.room, v_today, d.sid from due d
    on conflict (room_id, day, slot) do nothing
    returning room_id, slot
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'room', d.room,
           'slot', d.sid,
           'label', d.label,
           'elder', d.elder,
           'noname', d.noname,
           'dueAt', to_char(d.due_at at time zone 'Asia/Seoul', 'HH24:MI'),
           'subs', (select count(*) from public.ansim_push_subs p
                     where p.room_id = d.room and p.role = 'family')
         ) order by d.due_at), '[]'::jsonb)
    into v_out
    from due d
    join ins i on i.room_id = d.room and i.slot = d.sid;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

-- ------------------------------------------------------------
-- [4] 권한 — 내부용은 앱(anon)에서 막고, Edge Function(service_role)에는 명시적으로
-- ------------------------------------------------------------
revoke all on function public.ansim_cfg_at(text, text[])            from public, anon, authenticated;
revoke all on function public.ansim_push_due(integer, integer)      from public, anon, authenticated;
revoke all on function public.ansim_push_fail(bigint)               from public, anon, authenticated;
revoke all on function public.ansim_role(text, text)                from anon, authenticated;
revoke all on function public.ansim_mask_op(jsonb, text)            from anon, authenticated;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ansim_role(text, text)            to service_role;
    grant execute on function public.ansim_cfg_at(text, text[])        to service_role;
    grant execute on function public.ansim_push_due(integer, integer)  to service_role;
    grant execute on function public.ansim_push_fail(bigint)           to service_role;
    grant select, update, delete on public.ansim_push_subs             to service_role;
  end if;
end;
$$;

commit;

-- ============================================================
-- [점검]
-- ============================================================
-- (1) 구독 저장 함수가 고친 판인지 — 본문에 p_p256dh 가 있어야 정상
-- select position('p_p256dh is null' in prosrc) > 0 as fixed
--   from pg_proc where proname = 'ansim_push_subscribe';
-- (2) 지금 리마인드 대상 미리 보기 (service_role 또는 SQL Editor) — 실제 발송 기록도 남깁니다
-- select public.ansim_push_due();
