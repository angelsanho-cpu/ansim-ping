-- ============================================================
-- 안심핑 v6.1 — 밤사이 요약·안부 확인 보정 (v60 다음에 실행)
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 실행 순서: … v56_hardening → v59_update → v60_update → **이 파일** (마지막)
-- 작성: 2026-12-04 · 대상: app.js v6.1 · Edge Function ansim-push v6.1
-- ============================================================
--
-- ■ 왜 필요한가 (로컬 PostgreSQL 16 시나리오 시험에서 찾은 것)
--   1) v60 ansim_quiet_digest 는 '밤사이 놓친 약'이 없어도 조용한 시간이 끝나면
--      가족 구독이 있는 모든 방에 매일 아침 알림을 보냈습니다(기본값이 켜짐이라 사실상 매일).
--      → 조용한 시간 안에 약 시각이 있었고, 그 칸이 아직 기록 없음일 때만 보냅니다('못 먹음'은 이미 기록·알림이 나간 칸이라 제외 — 앱 카드도 같은 기준).
--        자정을 넘는 조용한 시간(22:00~07:00)이면 밤 10시 이후 칸은 '어제' 칸으로 봅니다.
--   2) v60 ansim_quiet_digest 는 [복약 중단](rx.stop)한 방에도 보냈습니다 → 중단한 방은 제외.
--   3) v60 ansim_nudge_due 는 켜진 약 칸이 하나도 없는 방(예: 주 1회 약만 있고 오늘은 아닌 날)에도
--      「오늘 기록 0건」 안부 알림을 보냈습니다 → 오늘 해당하는 약 칸이 있을 때만.
--
-- ■ 안전장치
--   - 함수 2개를 교체하고, 도우미 함수 1개(ansim_slots_for_day)를 추가합니다. 표·기록은 그대로.
--   - 모두 service_role(크론) 전용입니다.
--   - 되돌리기: v60 파일의 [4]·[5] 부분만 다시 실행하면 v6.0 동작으로 돌아갑니다.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 도우미 — 그날 해당하는 약 칸(켜짐·격일·주 1회 반영)과 기록 상태
--     ansim_push_due2 의 slot_def / cand 와 같은 규칙입니다.
-- ------------------------------------------------------------
create or replace function public.ansim_slots_for_day(p_room text, p_day date)
returns table (sid text, label text, mins integer, open boolean)
language sql
stable
security definer
set search_path = public
as $$
  with slot_def (sid, label, ord, def_on, def_time) as (
    values ('fast',   '아침 공복 약', 0, false, '06:30'),
           ('am',     '아침 약',      1, true,  '08:00'),
           ('lunch',  '점심 약',      2, true,  '12:30'),
           ('dinner', '저녁 약',      3, true,  '19:00'),
           ('bed',    '취침 전 약',   4, true,  '21:00')
  ),
  raw as (
    select s.sid, s.label, s.ord,
           coalesce((public.ansim_cfg_at(p_room, array['slots', s.sid, 'on']))::text::boolean, s.def_on)  as slot_on,
           coalesce(public.ansim_cfg_at(p_room, array['alarm', s.sid, 'time']) #>> '{}', s.def_time)      as hm,
           coalesce(public.ansim_cfg_at(p_room, array['slots', s.sid, 'cycle']) #>> '{}', 'daily')        as cycle,
           coalesce(public.ansim_cfg_at(p_room, array['slots', s.sid, 'dow']), '[1]'::jsonb)              as dow,
           coalesce(public.ansim_cfg_at(p_room, array['slots', s.sid, 'anchor']) #>> '{}', '')            as anchor
      from slot_def s
  )
  select r.sid, r.label,
         case when r.hm ~ '^[0-9]{1,2}:[0-9]{2}$'
              then least(split_part(r.hm, ':', 1)::int, 23) * 60 + least(split_part(r.hm, ':', 2)::int, 59)
              else null end as mins,
         coalesce((
           select o.op ->> 'v'
             from public.ansim_ping_ops o
            where o.room = p_room
              and o.op ->> 'k' = 'slot'
              and o.op ->> 'date' = p_day::text
              and o.op ->> 'slot' = r.sid
            order by (case when (o.op ->> 't') ~ '^[0-9]{1,15}$' then (o.op ->> 't')::bigint else 0 end) desc,
                     o.seq desc
            limit 1
         ), '') not in ('true', 'skip') as open
    from raw r
   where r.slot_on
     and (
       r.cycle not in ('every2', 'weekly')
       or (r.cycle = 'weekly'
           and (case when jsonb_typeof(r.dow) = 'array' and jsonb_array_length(r.dow) > 0
                     then r.dow else '[1]'::jsonb end) @> to_jsonb(extract(dow from p_day)::int))
       or (r.cycle = 'every2'
           and (r.anchor !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                or ((p_day - r.anchor::date) % 2 + 2) % 2 = 0))
     )
   order by r.ord;
$$;
revoke all on function public.ansim_slots_for_day(text, date) from public, anon, authenticated;
grant execute on function public.ansim_slots_for_day(text, date) to service_role;

-- ------------------------------------------------------------
-- [2] 「오늘 기록 0건」 안부 확인 — 오늘 해당하는 약 칸이 있을 때만
-- ------------------------------------------------------------
create or replace function public.ansim_nudge_due()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_nowm  integer := extract(hour from (now() at time zone 'Asia/Seoul'))::int * 60
                   + extract(minute from (now() at time zone 'Asia/Seoul'))::int;
  v_out   jsonb;
begin
  with subs as (
    select distinct p.room_id as room from public.ansim_push_subs p where p.role = 'family'
  ),
  cfg as (
    select s.room,
           coalesce((public.ansim_cfg_at(s.room, array['care', 'nudgeOn']))::text::boolean, true) as on_,
           coalesce(public.ansim_cfg_at(s.room, array['care', 'nudgeAt']) #>> '{}', '12:00')       as at_,
           coalesce((public.ansim_cfg_at(s.room, array['care', 'quietOn']))::text::boolean, true)  as quiet_on,
           coalesce(public.ansim_cfg_at(s.room, array['care', 'quietFrom']) #>> '{}', '22:00')     as quiet_from,
           coalesce(public.ansim_cfg_at(s.room, array['care', 'quietTo']) #>> '{}', '07:00')       as quiet_to,
           coalesce(public.ansim_cfg_at(s.room, array['elder']) #>> '{}', '')                      as elder,
           coalesce((public.ansim_cfg_at(s.room, array['push', 'noname']))::text::boolean, false)  as noname,
           coalesce(public.ansim_cfg_at(s.room, array['rx', 'stop']) #>> '{}', '')                 as rx_stop
      from subs s
  ),
  mins as (
    select c.*,
           case when c.at_ ~ '^[0-9]{1,2}:[0-9]{2}$'
                then least(split_part(c.at_, ':', 1)::int, 23) * 60 + least(split_part(c.at_, ':', 2)::int, 59)
                else 720 end as at_m,
           case when c.quiet_from ~ '^[0-9]{1,2}:[0-9]{2}$'
                then least(split_part(c.quiet_from, ':', 1)::int, 23) * 60 + least(split_part(c.quiet_from, ':', 2)::int, 59)
                else 22 * 60 end as qa,
           case when c.quiet_to ~ '^[0-9]{1,2}:[0-9]{2}$'
                then least(split_part(c.quiet_to, ':', 1)::int, 23) * 60 + least(split_part(c.quiet_to, ':', 2)::int, 59)
                else 7 * 60 end as qb
      from cfg c
  ),
  due as (
    select m.* from mins m
     where m.on_
       and m.rx_stop !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       and v_nowm >= m.at_m
       and not (
         m.quiet_on and m.qa <> m.qb
         and case when m.qa < m.qb then v_nowm >= m.qa and v_nowm < m.qb
                  else v_nowm >= m.qa or v_nowm < m.qb end
       )
       -- v6.1 오늘 해당하는 약 칸이 하나라도 있어야 하고, 그 약 시각이 이미 지났어야 합니다
       --      (첫 약이 저녁인 날 낮 12시에 '기록 0건' 안부가 가지 않게)
       and exists (select 1 from public.ansim_slots_for_day(m.room, v_today) sd where sd.mins <= v_nowm)
  ),
  silent as (
    select d.* from due d
     where not exists (
       select 1 from public.ansim_ping_ops o
        where o.room = d.room
          and o.op ->> 'date' = v_today::text
          and o.op ->> 'k' in ('slot', 'prn', 'mood', 'memo', 'handover', 'chips', 'slotphoto')
     )
  ),
  ins as (
    insert into public.ansim_push_sent (room_id, day, slot)
    select s.room, v_today, 'nudge' from silent s
    on conflict (room_id, day, slot) do nothing
    returning room_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'room', s.room, 'elder', s.elder, 'noname', s.noname
         )), '[]'::jsonb)
    into v_out
    from silent s join ins i on i.room_id = s.room;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;
revoke all on function public.ansim_nudge_due() from public, anon, authenticated;
grant execute on function public.ansim_nudge_due() to service_role;

-- ------------------------------------------------------------
-- [3] 밤사이 놓친 약 요약 — 실제로 놓친 칸이 있을 때만, 중단한 방 제외
-- ------------------------------------------------------------
create or replace function public.ansim_quiet_digest()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_nowm  integer := extract(hour from (now() at time zone 'Asia/Seoul'))::int * 60
                   + extract(minute from (now() at time zone 'Asia/Seoul'))::int;
  v_out   jsonb;
begin
  with subs as (
    select distinct p.room_id as room from public.ansim_push_subs p where p.role = 'family'
  ),
  cfg as (
    select s.room,
           coalesce((public.ansim_cfg_at(s.room, array['care', 'quietDigest']))::text::boolean, true) as dig,
           coalesce((public.ansim_cfg_at(s.room, array['care', 'quietOn']))::text::boolean, true)     as quiet_on,
           coalesce(public.ansim_cfg_at(s.room, array['care', 'quietFrom']) #>> '{}', '22:00')        as qf,
           coalesce(public.ansim_cfg_at(s.room, array['care', 'quietTo']) #>> '{}', '07:00')          as qt,
           coalesce(public.ansim_cfg_at(s.room, array['elder']) #>> '{}', '')                         as elder,
           coalesce((public.ansim_cfg_at(s.room, array['push', 'noname']))::text::boolean, false)     as noname,
           coalesce(public.ansim_cfg_at(s.room, array['rx', 'stop']) #>> '{}', '')                    as rx_stop
      from subs s
  ),
  ok as (
    select c.*,
           case when c.qf ~ '^[0-9]{1,2}:[0-9]{2}$'
                then least(split_part(c.qf, ':', 1)::int, 23) * 60 + least(split_part(c.qf, ':', 2)::int, 59) else 22 * 60 end as a,
           case when c.qt ~ '^[0-9]{1,2}:[0-9]{2}$'
                then least(split_part(c.qt, ':', 1)::int, 23) * 60 + least(split_part(c.qt, ':', 2)::int, 59) else 7 * 60 end as b
      from cfg c
     where c.dig and c.quiet_on
       and c.rx_stop !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  ),
  win as (
    -- 조용한 시간이 끝난 뒤 3시간 안에만 (하루 한 번)
    select o.* from ok o
     where o.a <> o.b
       and ((v_nowm - o.b + 1440) % 1440) between 0 and 180
       and not exists (
         select 1 from public.ansim_push_sent s
          where s.room_id = o.room and s.day = v_today and s.slot = 'digest'
       )
  ),
  missed as (
    -- 오늘 칸: 조용한 시간 안(자정을 넘으면 0시~끝 시각)
    select w.room, x.sid, x.label, x.mins, false as yday
      from win w, lateral public.ansim_slots_for_day(w.room, v_today) x
     where x.open and x.mins is not null
       and x.mins < w.b
       and (w.a > w.b or x.mins >= w.a)
       and x.mins <= v_nowm
    union all
    -- 어제 칸: 자정을 넘는 조용한 시간의 앞부분(시작 시각~자정)
    select w.room, x.sid, x.label, x.mins, true as yday
      from win w, lateral public.ansim_slots_for_day(w.room, v_today - 1) x
     where w.a > w.b
       and x.open and x.mins is not null
       and x.mins >= w.a
  ),
  agg as (
    select w.room, w.elder, w.noname, w.a, w.b,
           count(m.*)::int as n,
           jsonb_agg(jsonb_build_object('slot', m.sid, 'label', m.label, 'yday', m.yday,
                     'at', lpad((m.mins / 60)::text, 2, '0') || ':' || lpad((m.mins % 60)::text, 2, '0'))
                     order by m.yday desc, m.mins) as items
      from win w join missed m on m.room = w.room
     group by w.room, w.elder, w.noname, w.a, w.b
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'room', g.room, 'elder', g.elder, 'noname', g.noname, 'n', g.n, 'items', g.items,
           'from', lpad((g.a / 60)::text, 2, '0') || ':' || lpad((g.a % 60)::text, 2, '0'),
           'to',   lpad((g.b / 60)::text, 2, '0') || ':' || lpad((g.b % 60)::text, 2, '0')
         )), '[]'::jsonb)
    into v_out
    from agg g
   where g.n > 0;

  if v_out is not null and jsonb_array_length(v_out) > 0 then
    insert into public.ansim_push_sent (room_id, day, slot)
    select x.room, v_today, 'digest'
      from jsonb_to_recordset(v_out) as x(room text)
    on conflict (room_id, day, slot) do nothing;
  end if;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;
revoke all on function public.ansim_quiet_digest() from public, anon, authenticated;
grant execute on function public.ansim_quiet_digest() to service_role;

commit;

-- ============================================================
-- 확인용 (선택)
-- ============================================================
-- select * from public.ansim_slots_for_day('<방>', (now() at time zone 'Asia/Seoul')::date);
-- select public.ansim_quiet_digest();
-- select public.ansim_nudge_due();
-- ============================================================
