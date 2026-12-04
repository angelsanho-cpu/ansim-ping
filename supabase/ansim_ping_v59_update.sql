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
--   - 실행 전 상태로 되돌리려면 v55_push_fix 의 [3] ansim_push_due 부분을 다시 실행하면 됩니다.
--     (v50 정의로 되돌리면 안 됩니다 — v55 에서 고친 리마인드 오류가 다시 생깁니다)
--   - v5.9.1(2026-12-04): [3]을 v55 정의 기반으로 다시 씀 · PostgreSQL 16에서 조각 설정·체크 취소·
--     주 1회·조용한 시간(자정 넘김·시작=끝)·처방 종료·요양보호사 수신·중복 발송 방지를 확인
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
--     ※ v5.9.1: v55_push_fix 의 정의를 바탕으로 다시 썼습니다.
--       (처음 v5.9 판은 v50 정의를 바탕으로 해서, 실행하면 v55 에서 고친
--        ② 조각 설정 ③ 격일·주 1회 ④ 체크 취소 ⑤ 'H:MM' 시각 처리가 다시 고장 났습니다)
--     설정값은 v55 와 같이 ansim_cfg_at(칸·항목마다 그 값을 가진 가장 최근 기록)으로 읽습니다.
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
  v_nowm  integer := extract(hour from (now() at time zone 'Asia/Seoul'))::int * 60
                   + extract(minute from (now() at time zone 'Asia/Seoul'))::int;
  v_grace integer := greatest(0, least(coalesce(p_grace_min, 15), 720));
  v_win   integer := greatest(5, least(coalesce(p_window_min, 180), 720));
  v_out   jsonb;
begin
  delete from public.ansim_push_sent where day < (v_today - 30);

  with sub_rooms as (
    -- 구독이 하나라도 있는 방만 계산 (가족 · 요양보호사)
    select p.room_id as room,
           bool_or(p.role = 'family')    as has_family,
           bool_or(p.role = 'caregiver') as has_care
      from public.ansim_push_subs p
     where p.role in ('family', 'caregiver')
     group by p.room_id
  ),
  room_cfg as (
    select s.room, s.has_family, s.has_care,
           coalesce(public.ansim_cfg_at(s.room, array['elder']) #>> '{}', '')                          as elder,
           coalesce((public.ansim_cfg_at(s.room, array['push', 'noname']))::text::boolean, false)      as noname,
           coalesce((public.ansim_cfg_at(s.room, array['care', 'quietOn']))::text::boolean, true)      as quiet_on,
           coalesce(public.ansim_cfg_at(s.room, array['care', 'quietFrom']) #>> '{}', '22:00')         as quiet_from,
           coalesce(public.ansim_cfg_at(s.room, array['care', 'quietTo']) #>> '{}', '07:00')           as quiet_to,
           coalesce((public.ansim_cfg_at(s.room, array['care', 'toCare']))::text::boolean, false)      as to_care,
           coalesce(public.ansim_cfg_at(s.room, array['rx', 'end']) #>> '{}', '')                      as rx_end
      from sub_rooms s
  ),
  rooms as (
    select rc.*,
           -- 앱 hmMins 와 같이 'H:MM'·'HH:MM' → 분, 아니면 기본값
           case when rc.quiet_from ~ '^[0-9]{1,2}:[0-9]{2}$'
                then least(split_part(rc.quiet_from, ':', 1)::int, 23) * 60 + least(split_part(rc.quiet_from, ':', 2)::int, 59)
                else 22 * 60 end as qa,
           case when rc.quiet_to ~ '^[0-9]{1,2}:[0-9]{2}$'
                then least(split_part(rc.quiet_to, ':', 1)::int, 23) * 60 + least(split_part(rc.quiet_to, ':', 2)::int, 59)
                else 7 * 60 end as qb
      from room_cfg rc
     where (rc.has_family or (rc.to_care and rc.has_care))
       -- 처방 종료일이 지난 방은 보내지 않음 (앱 activeSlots 와 같음: 종료일 당일까지는 보냄)
       and (rc.rx_end !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or v_today <= rc.rx_end::date)
  ),
  quiet_ok as (
    -- 앱 quietNow 와 같은 판단 (시작=끝이면 꺼짐, 자정을 넘기는 구간 처리)
    select r.* from rooms r
     where not (
       r.quiet_on and r.qa <> r.qb
       and case when r.qa < r.qb then v_nowm >= r.qa and v_nowm < r.qb
                else v_nowm >= r.qa or v_nowm < r.qb end
     )
  ),
  slot_def (sid, label, ord, def_on, def_alarm, def_time) as (
    values ('fast',   '아침 공복 약', 0, false, false, '06:30'),
           ('am',     '아침 약',      1, true,  true,  '08:00'),
           ('lunch',  '점심 약',      2, true,  true,  '12:30'),
           ('dinner', '저녁 약',      3, true,  true,  '19:00'),
           ('bed',    '취침 전 약',   4, true,  true,  '21:00')
  ),
  raw as (
    select r.room, r.elder, r.noname, r.to_care, r.has_family, r.has_care,
           s.sid, s.label, s.ord,
           coalesce((public.ansim_cfg_at(r.room, array['slots', s.sid, 'on']))::text::boolean, s.def_on)       as slot_on,
           coalesce((public.ansim_cfg_at(r.room, array['alarm', s.sid, 'on']))::text::boolean, s.def_alarm)    as alarm_on,
           coalesce(public.ansim_cfg_at(r.room, array['alarm', s.sid, 'time']) #>> '{}', s.def_time)           as hm,
           coalesce(public.ansim_cfg_at(r.room, array['slots', s.sid, 'cycle']) #>> '{}', 'daily')             as cycle,
           coalesce(public.ansim_cfg_at(r.room, array['slots', s.sid, 'dow']), '[1]'::jsonb)                   as dow,
           coalesce(public.ansim_cfg_at(r.room, array['slots', s.sid, 'anchor']) #>> '{}', '')                 as anchor
      from quiet_ok r
     cross join slot_def s
  ),
  cand as (
    select raw.*,
           (v_today + (case when raw.hm ~ '^[0-9]{1,2}:[0-9]{2}$'
                             and split_part(raw.hm, ':', 1)::int between 0 and 23
                             and split_part(raw.hm, ':', 2)::int between 0 and 59
                            then raw.hm::time end)) at time zone 'Asia/Seoul' as due_at
      from raw
     where raw.slot_on and raw.alarm_on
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
