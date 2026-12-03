-- ============================================================
-- 안심핑 v5.0 — 🔔 무료 웹 푸시 알림 (0원)
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 실행 순서: v4_rls → v41_patch → v41_purge_cleanup → v46_retention_metrics
--            → v47_touch_purge → v48_keys_clock → **이 파일** (마지막)
-- 작성: 2026-12-03 · 대상: app.js v5.0 (v=67) · sw.js ansim-v50-1
-- ============================================================
--
-- ■ 무엇을 만드나요
--   1) ansim_push_subs   — 이 기기의 브라우저 푸시 구독(endpoint·키)을 방·역할별로 보관
--   2) ansim_push_sent   — 같은 약·같은 날 리마인드를 두 번 보내지 않게 보낸 기록
--   3) RPC 3종
--      · ansim_push_subscribe   (방 열쇠 확인 → 이 기기 구독 저장)
--      · ansim_push_unsubscribe (방 열쇠 확인 → 이 기기 구독 삭제)
--      · ansim_push_due         (크론: 약 시각이 지났는데 기록이 없는 방 목록)
--
-- ■ 안전장치
--   - 두 테이블 모두 RLS를 켜고 정책을 만들지 않습니다 → anon 키로 직접 읽기/쓰기 불가.
--     저장·삭제는 방 열쇠(토큰)를 확인하는 security definer 함수로만 합니다.
--   - 구독은 '내 역할'로만 저장할 수 있습니다(다른 역할 기기로 가장 금지). 방·역할당 5대까지.
--   - ansim_push_due 는 service_role 만 실행할 수 있습니다(크론 Edge Function 전용).
--   - 푸시 본문에는 약 이름·시각만 넣고 성함은 [알림에 성함 넣지 않기] 설정을 따릅니다.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 이 기기 푸시 구독
-- ------------------------------------------------------------
create table if not exists public.ansim_push_subs (
  id          bigint generated always as identity primary key,
  room_id     text not null references public.ansim_ping_rooms(id) on delete cascade,
  role        text not null check (role in ('senior', 'caregiver', 'family')),
  endpoint    text not null,
  p256dh      text not null,
  auth        text not null,
  ua          text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  last_ok_at  timestamptz,
  fail_count  integer not null default 0,
  unique (room_id, endpoint)
);

comment on table public.ansim_push_subs is
  '안심핑 v5.0 무료 웹 푸시 구독 — 한 기기(endpoint)가 여러 방을 받을 수 있습니다(방·기기 단위 1행)';

create index if not exists ansim_push_subs_room_role on public.ansim_push_subs (room_id, role);

alter table public.ansim_push_subs enable row level security;
-- 정책을 만들지 않습니다 → anon/authenticated 는 직접 SELECT/INSERT 할 수 없습니다.
revoke all on table public.ansim_push_subs from anon, authenticated;

-- ------------------------------------------------------------
-- [2] 같은 약·같은 날 리마인드 중복 방지
-- ------------------------------------------------------------
create table if not exists public.ansim_push_sent (
  room_id text not null references public.ansim_ping_rooms(id) on delete cascade,
  day     date not null,
  slot    text not null,
  sent_at timestamptz not null default now(),
  primary key (room_id, day, slot)
);

comment on table public.ansim_push_sent is
  '안심핑 v5.0 크론 리마인드 발송 기록 — 방·날짜·복약칸 당 1회';

alter table public.ansim_push_sent enable row level security;
revoke all on table public.ansim_push_sent from anon, authenticated;

-- ------------------------------------------------------------
-- [3] 구독 저장 — 방 열쇠 확인 후 '내 역할'로만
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
  -- 구독은 자기 역할로만 — 요양보호사 기기가 자녀인 척 저장하지 못합니다
  if p_role <> v_role then
    raise exception 'role mismatch' using errcode = '42501';
  end if;

  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 800 then
    raise exception 'bad endpoint' using errcode = '22023';
  end if;
  if p256dh is null or p256dh !~ '^[A-Za-z0-9_-]{40,200}$' then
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
  values (p_room, p_role, p_endpoint, p256dh, p_auth, left(coalesce(p_ua, ''), 300))
  on conflict (room_id, endpoint) do update
     set role = excluded.role,
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         ua = excluded.ua,
         updated_at = now(),
         fail_count = 0
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

revoke all on function public.ansim_push_subscribe(text, text, text, text, text, text, text) from public;
grant execute on function public.ansim_push_subscribe(text, text, text, text, text, text, text) to anon, authenticated;

-- ------------------------------------------------------------
-- [4] 구독 삭제 — 알림 끄기 (이 기기 것만)
-- ------------------------------------------------------------
create or replace function public.ansim_push_unsubscribe(
  p_room     text,
  p_token    text,
  p_endpoint text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_n    integer := 0;
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if p_endpoint is null or p_endpoint = '' then
    return jsonb_build_object('ok', true, 'removed', 0);
  end if;

  delete from public.ansim_push_subs s
   where s.room_id = p_room
     and s.endpoint = p_endpoint
     and s.role = v_role;
  get diagnostics v_n = row_count;

  return jsonb_build_object('ok', true, 'removed', v_n);
end;
$$;

revoke all on function public.ansim_push_unsubscribe(text, text, text) from public;
grant execute on function public.ansim_push_unsubscribe(text, text, text) to anon, authenticated;

-- ------------------------------------------------------------
-- [5] 크론 — 약 시각이 지났는데 오늘 기록이 없는 방
--     (service_role 전용. Edge Function ansim-push 의 mode=cron 이 부릅니다)
--     · 한국 시간(Asia/Seoul) 기준
--     · 기본: 15분 지난 뒤 ~ 3시간 안쪽만 (밤새 밀린 알림을 아침에 몰아 보내지 않음)
--     · 같은 날 같은 칸은 ansim_push_sent 로 1회만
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
  -- 30일 지난 발송 기록 정리
  delete from public.ansim_push_sent where day < (v_today - 30);

  with cfg as (
    select distinct on (o.room) o.room, o.op -> 'v' as v
      from public.ansim_ping_ops o
     where o.op ->> 'k' = 'config'
       and jsonb_typeof(o.op -> 'v') = 'object'
     order by o.room, o.seq desc
  ),
  slot_def (sid, label, ord) as (
    values ('fast', '아침 공복 약', 0),
           ('am', '아침 약', 1),
           ('lunch', '점심 약', 2),
           ('dinner', '저녁 약', 3),
           ('bed', '취침 전 약', 4)
  ),
  cand as (
    select c.room,
           s.sid,
           s.label,
           s.ord,
           coalesce(c.v ->> 'elder', '') as elder,
           coalesce((c.v -> 'push' ->> 'noname')::boolean, false) as noname,
           (v_today + (case when (c.v -> 'alarm' -> s.sid ->> 'time') ~ '^[0-9]{2}:[0-9]{2}$'
                            then (c.v -> 'alarm' -> s.sid ->> 'time')::time end))
             at time zone 'Asia/Seoul' as due_at
      from cfg c
      cross join slot_def s
     where coalesce((c.v -> 'slots' -> s.sid ->> 'on')::boolean, false)
       and coalesce((c.v -> 'alarm' -> s.sid ->> 'on')::boolean, false)
  ),
  due as (
    select * from cand
     where due_at is not null
       and due_at <= v_now - make_interval(mins => v_grace)
       and due_at >= v_now - make_interval(mins => v_win)
       and not exists (
         select 1 from public.ansim_ping_ops o
          where o.room = cand.room
            and o.op ->> 'k' = 'slot'
            and o.op ->> 'date' = v_today::text
            and o.op ->> 'slot' = cand.sid
            and coalesce(o.op ->> 'v', '') in ('true', 'skip')
       )
       and exists (
         select 1 from public.ansim_push_subs p
          where p.room_id = cand.room and p.role = 'family'
       )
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

revoke all on function public.ansim_push_due(integer, integer) from public;
revoke all on function public.ansim_push_due(integer, integer) from anon, authenticated;
grant execute on function public.ansim_push_due(integer, integer) to service_role;

-- ------------------------------------------------------------
-- [6] 발송 실패 기록 — Edge Function(service_role) 전용
--     연속 8번 실패한 구독은 정리합니다(폰을 바꿔 죽은 주소가 쌓이지 않게)
-- ------------------------------------------------------------
create or replace function public.ansim_push_fail(p_id bigint)
returns void
language sql
security definer
set search_path = public
as $$
  update public.ansim_push_subs
     set fail_count = fail_count + 1,
         updated_at = now()
   where id = p_id;

  delete from public.ansim_push_subs where id = p_id and fail_count >= 8;
$$;

revoke all on function public.ansim_push_fail(bigint) from public;
revoke all on function public.ansim_push_fail(bigint) from anon, authenticated;
grant execute on function public.ansim_push_fail(bigint) to service_role;

commit;

-- ============================================================
-- 확인 쿼리 (선택)
-- ============================================================
-- 1) 테이블·RLS 확인 — rowsecurity 가 true 여야 합니다
--    select relname, relrowsecurity from pg_class where relname in ('ansim_push_subs','ansim_push_sent');
-- 2) 이 방의 구독 수
--    select room_id, role, count(*) from public.ansim_push_subs group by 1,2 order by 1;
-- 3) 지금 리마인드 대상 (크론이 볼 목록, service_role 로 실행)
--    select public.ansim_push_due();
