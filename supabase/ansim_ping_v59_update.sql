-- ============================================================
-- 안심핑 v5.9 — 복약 안전·알림 보강 (선택 실행 · 기존 데이터 그대로)
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 실행 순서: … v55_push_fix → v56_hardening → **이 파일** (마지막)
-- 작성: 2026-12-03 · 대상: app.js v5.9 (v=76) · sw.js ansim-v59-1
-- ============================================================
--
-- ■ 이 파일이 하는 일 (모두 되돌릴 수 있는 추가/교체)
--   1) 조회 인덱스 2개 (없을 때만 만듭니다)
--   2) ansim_push_history  — 이 방의 '리마인드 발송 기록' 최근 10건을 방 열쇠로만 조회
--   3) ansim_push_due 교체 — 아래 세 가지를 서버에서도 반영
--        · 조용한 시간(care.quietOn/quietFrom/quietTo)에는 발송하지 않음
--        · 처방 종료일(cfg.rx.end)이 지난 방은 발송하지 않음
--        · care.toCare 가 켜진 방은 요양보호사 구독에도 발송
--   4) 권한 정리
--
-- ■ 안전장치
--   - 새 테이블을 만들지 않습니다. 기존 표·기존 열쇠·기존 기록은 그대로입니다.
--   - create table 이 없으므로 데이터 손실 위험이 없습니다.
--   - 실행 전 상태로 되돌리려면 v50 의 ansim_push_due 정의를 다시 실행하면 됩니다.
--   - 이 파일을 실행하지 않아도 앱(v5.9)은 그대로 동작합니다.
--     (조용한 시간은 이 폰 알람에만 적용되고, 서버 발송 기록 카드는 'SQL 전' 안내를 보여 줍니다)
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 조회 인덱스 — 자주 쓰는 경로만 (없을 때만)
-- ------------------------------------------------------------
create index if not exists ansim_ping_ops_room_seq on public.ansim_ping_ops (room, seq);
create index if not exists ansim_ping_ops_room_k on public.ansim_ping_ops (room, (op ->> 'k'));
create index if not exists ansim_push_sent_room_day on public.ansim_push_sent (room_id, day desc);

-- ------------------------------------------------------------
-- [2] 리마인드 발송 기록 조회 — 방 열쇠(토큰)를 확인한 사람만
--     app.js 의 [설정 → 알림 상태 → 발송 기록 보기]가 이 함수를 부릅니다.
-- ------------------------------------------------------------
create or replace function public.ansim_push_history(
  p_room  text,
  p_token text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_out  jsonb;
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'day', s.day,
           'slot', s.slot,
           'sent_at', to_char(s.sent_at at time zone 'Asia/Seoul', 'YYYY-MM-DD HH24:MI')
         ) order by s.sent_at desc), '[]'::jsonb)
    into v_out
    from (
      select day, slot, sent_at
        from public.ansim_push_sent
       where room_id = p_room
       order by sent_at desc
       limit 10
    ) s;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;

revoke all on function public.ansim_push_history(text, text) from public;
grant execute on function public.ansim_push_history(text, text) to anon, authenticated;

-- ------------------------------------------------------------
-- [3] ansim_push_due 교체 — 조용한 시간 · 처방 종료일 · 요양보호사 수신
--     (v50 의 같은 이름 함수를 그대로 덮어씁니다. 인자는 같습니다)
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
  v_now    timestamptz := now();
  v_today  date := (now() at time zone 'Asia/Seoul')::date;
  v_hm     text := to_char((now() at time zone 'Asia/Seoul'), 'HH24:MI');
  v_grace  integer := greatest(0, least(coalesce(p_grace_min, 15), 720));
  v_win    integer := greatest(5, least(coalesce(p_window_min, 180), 720));
  v_out    jsonb;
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
  room_care as (
    select c.room,
           coalesce(c.v ->> 'elder', '') as elder,
           coalesce((c.v -> 'push' ->> 'noname')::boolean, false) as noname,
           coalesce((c.v -> 'care' ->> 'quietOn')::boolean, true) as quiet_on,
           coalesce(c.v -> 'care' ->> 'quietFrom', '22:00') as quiet_from,
           coalesce(c.v -> 'care' ->> 'quietTo', '07:00') as quiet_to,
           coalesce((c.v -> 'care' ->> 'toCare')::boolean, false) as to_care,
           coalesce(c.v -> 'rx' ->> 'end', '') as rx_end
      from cfg c
  ),
  slot_def (sid, label, ord) as (
    values ('fast', '아침 공복 약', 0),
           ('am', '아침 약', 1),
           ('lunch', '점심 약', 2),
           ('dinner', '저녁 약', 3),
           ('bed', '취침 전 약', 4)
  ),
  cand as (
    select r.room,
           s.sid,
           s.label,
           s.ord,
           r.elder,
           r.noname,
           r.to_care,
           (v_today + (case when (c.v -> 'alarm' -> s.sid ->> 'time') ~ '^[0-9]{2}:[0-9]{2}$'
                            then (c.v -> 'alarm' -> s.sid ->> 'time')::time end))
             at time zone 'Asia/Seoul' as due_at
      from cfg c
      join room_care r on r.room = c.room
      cross join slot_def s
     where coalesce((c.v -> 'slots' -> s.sid ->> 'on')::boolean, false)
       and coalesce((c.v -> 'alarm' -> s.sid ->> 'on')::boolean, false)
       /* v5.9 처방 종료일이 지난 방은 보내지 않음 */
       and (r.rx_end !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or v_today <= r.rx_end::date)
  ),
  due as (
    select * from cand
     where due_at is not null
       and due_at <= v_now - make_interval(mins => v_grace)
       and due_at >= v_now - make_interval(mins => v_win)
       /* v5.9 조용한 시간에는 보내지 않음 (자정을 넘기는 구간도 처리) */
       and not (
         (select quiet_on from room_care r where r.room = cand.room)
         and (select quiet_from from room_care r where r.room = cand.room) <> (select quiet_to from room_care r where r.room = cand.room)
         and case
               when (select quiet_from from room_care r where r.room = cand.room)
                  < (select quiet_to from room_care r where r.room = cand.room)
               then v_hm >= (select quiet_from from room_care r where r.room = cand.room)
                and v_hm <  (select quiet_to from room_care r where r.room = cand.room)
               else v_hm >= (select quiet_from from room_care r where r.room = cand.room)
                 or v_hm <  (select quiet_to from room_care r where r.room = cand.room)
             end
       )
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
          where p.room_id = cand.room
            and (p.role = 'family' or (cand.to_care and p.role = 'caregiver'))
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
           'toCare', d.to_care,
           'dueAt', to_char(d.due_at at time zone 'Asia/Seoul', 'HH24:MI'),
           'subs', (select count(*) from public.ansim_push_subs p
                     where p.room_id = d.room
                       and (p.role = 'family' or (d.to_care and p.role = 'caregiver')))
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

commit;

-- ============================================================
-- 확인용 (선택)
-- ============================================================
-- select proname, pg_get_function_identity_arguments(oid)
--   from pg_proc where proname in ('ansim_push_due','ansim_push_history');
--
-- select room_id, day, slot, sent_at
--   from public.ansim_push_sent order by sent_at desc limit 10;
-- ============================================================
