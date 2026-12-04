-- ============================================================
-- 안심핑 v6.0 — 알림 단계 · 안부 확인 · 밤사이 요약 · 서버 상태 · 정리
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 실행 순서: … v55_push_fix → v56_hardening → v59_update → **이 파일** (마지막)
-- 작성: 2026-12-04 · 대상: app.js v6.0 (v=80) · sw.js ansim-v60-1
-- ============================================================
--
-- ■ 이 파일이 하는 일 (전부 추가/교체 — 기존 데이터는 그대로)
--   1) ansim_push_due2 — 단계별 미복용 알림
--        · first : 약 시각 +15분(기본) 뒤 자녀에게 (v5.9와 같은 동작)
--        · care  : 그 뒤 care.escCare분이 지나도 기록이 없으면 요양보호사에게
--        · fam2  : 그 뒤 care.escFam분이 지나도 없으면 자녀에게 한 번 더
--        · 처방 종료일이 지나도 '조용히 멈추지' 않습니다 — rx.stop(중단)일 때만 멈춥니다
--   2) ansim_nudge_due — 「오늘 기록 0건」 안부 확인 (하루 1회)
--   3) ansim_quiet_digest — 조용한 시간에 걸려 못 보낸 약을 아침에 한 번 요약
--   4) ansim_cron_log · ansim_cron_note · ansim_cron_status — 크론이 실제로 돌았는지 앱에서 확인
--   5) ansim_invite_state — 초대 링크 유효기간을 서버에서도 확인
--   6) ansim_v60_cleanup — 열람 기록·발송 기록 보유 정리
--
-- ■ 안전장치
--   - 새 테이블은 로그 1개뿐이고, 기존 표·열쇠·기록은 건드리지 않습니다.
--   - 함수는 service_role(크론) 또는 방 열쇠를 확인한 호출만 실행됩니다.
--   - v59의 ansim_push_due 는 지우지 않습니다(되돌리기 쉬움). Edge Function이 v6.0이면 v2를 씁니다.
--   - 되돌리기: Edge Function을 v5.9로 되돌리면 v59 SQL의 ansim_push_due 를 그대로 씁니다.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 크론 실행 기록 (누가 언제 돌았는지)
-- ------------------------------------------------------------
create table if not exists public.ansim_cron_log (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  version text not null default '',
  stage   text not null default '',
  due     integer not null default 0,
  sent    integer not null default 0
);
alter table public.ansim_cron_log enable row level security;
revoke all on table public.ansim_cron_log from anon, authenticated;

create index if not exists ansim_cron_log_at on public.ansim_cron_log (at desc);

create or replace function public.ansim_cron_note(
  p_version text default '',
  p_stage   text default '',
  p_due     integer default 0,
  p_sent    integer default 0
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.ansim_cron_log (version, stage, due, sent)
  values (left(coalesce(p_version, ''), 20), left(coalesce(p_stage, ''), 12),
          greatest(0, coalesce(p_due, 0)), greatest(0, coalesce(p_sent, 0)));
$$;
revoke all on function public.ansim_cron_note(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.ansim_cron_note(text, text, integer, integer) to service_role;

-- 앱에서 보는 '크론이 실제로 돌았나' — 방 열쇠가 맞아야 보입니다.
create or replace function public.ansim_cron_status(p_room text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
  v_last timestamptz;
  v_ver  text;
  v_mine timestamptz;
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  select l.at, l.version into v_last, v_ver
    from public.ansim_cron_log l
   order by l.at desc
   limit 1;

  select max(s.sent_at) into v_mine
    from public.ansim_push_sent s
   where s.room_id = p_room;

  return jsonb_build_object(
    'ok', true,
    'last', to_char(v_last at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS'),
    'version', coalesce(v_ver, ''),
    'roomLast', to_char(v_mine at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS')
  );
end;
$$;
revoke all on function public.ansim_cron_status(text, text) from public;
grant execute on function public.ansim_cron_status(text, text) to anon, authenticated;

-- ------------------------------------------------------------
-- [2] 초대 링크 유효기간 — 서버에서도 확인 (앱은 이 값을 함께 봅니다)
-- ------------------------------------------------------------
create or replace function public.ansim_invite_state(p_room text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
  v_exp  text;
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  v_exp := coalesce(public.ansim_cfg_at(p_room, array['invite', 'exp']) #>> '{}', '');
  return jsonb_build_object(
    'role', v_role,
    'exp', case when v_exp ~ '^\d{4}-\d{2}-\d{2}$' then v_exp else '' end,
    'expired', (v_exp ~ '^\d{4}-\d{2}-\d{2}$' and (now() at time zone 'Asia/Seoul')::date > v_exp::date)
  );
end;
$$;
revoke all on function public.ansim_invite_state(text, text) from public;
grant execute on function public.ansim_invite_state(text, text) to anon, authenticated;

-- ------------------------------------------------------------
-- [3] 단계별 미복용 알림 (v59의 ansim_push_due 를 대체하는 v2)
--     ※ v55의 ansim_cfg_at(항목별 최신값)을 씁니다 — v50 정의로 되돌리면 안 됩니다.
-- ------------------------------------------------------------
create or replace function public.ansim_push_due2(
  p_stage     text    default 'first',
  p_grace_min integer default 15,
  p_window_min integer default 240
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stage text := case when p_stage in ('first', 'care', 'fam2') then p_stage else 'first' end;
  v_now   timestamptz := now();
  v_today date := (now() at time zone 'Asia/Seoul')::date;
  v_nowm  integer := extract(hour from (now() at time zone 'Asia/Seoul'))::int * 60
                   + extract(minute from (now() at time zone 'Asia/Seoul'))::int;
  v_grace integer := greatest(0, least(coalesce(p_grace_min, 15), 720));
  v_win   integer := greatest(5, least(coalesce(p_window_min, 240), 720));
  v_out   jsonb;
begin
  delete from public.ansim_push_sent where day < (v_today - 40);

  with sub_rooms as (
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
           coalesce((public.ansim_cfg_at(s.room, array['care', 'hideCareName']))::text::boolean, true)  as noname_care,
           coalesce((public.ansim_cfg_at(s.room, array['care', 'escOn']))::text::boolean, true)        as esc_on,
           coalesce((public.ansim_cfg_at(s.room, array['care', 'escCare']))::text::int, 15)             as esc_care,
           coalesce((public.ansim_cfg_at(s.room, array['care', 'escFam']))::text::int, 60)               as esc_fam,
           coalesce(public.ansim_cfg_at(s.room, array['rx', 'stop']) #>> '{}', '')                      as rx_stop
      from sub_rooms s
  ),
  rooms as (
    select rc.*,
           case when rc.quiet_from ~ '^[0-9]{1,2}:[0-9]{2}$'
                then least(split_part(rc.quiet_from, ':', 1)::int, 23) * 60 + least(split_part(rc.quiet_from, ':', 2)::int, 59)
                else 22 * 60 end as qa,
           case when rc.quiet_to ~ '^[0-9]{1,2}:[0-9]{2}$'
                then least(split_part(rc.quiet_to, ':', 1)::int, 23) * 60 + least(split_part(rc.quiet_to, ':', 2)::int, 59)
                else 7 * 60 end as qb,
           greatest(5, least(coalesce(rc.esc_care, 15), 120)) as care_min,
           greatest(15, least(coalesce(rc.esc_fam, 60), 240)) as fam_min
      from room_cfg rc
     where (rc.has_family or (rc.has_care and rc.to_care))
       -- v6.0: 처방 종료일(rx.end)로는 멈추지 않습니다. [중단]을 고른 방만 멈춥니다.
       and (rc.rx_stop !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
  ),
  quiet_ok as (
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
    select r.room, r.elder, r.noname, r.noname_care, r.to_care, r.has_family, r.has_care,
           r.esc_on, r.care_min, r.fam_min,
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
  notake as (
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
  staged as (
    select n.*,
           (select max(s.sent_at) from public.ansim_push_sent s
             where s.room_id = n.room and s.day = v_today and s.slot = n.sid) as first_at,
           (select max(s.sent_at) from public.ansim_push_sent s
             where s.room_id = n.room and s.day = v_today and s.slot = 'care:' || n.sid) as care_at,
           (select max(s.sent_at) from public.ansim_push_sent s
             where s.room_id = n.room and s.day = v_today and s.slot = 'fam:' || n.sid) as fam_at
      from notake n
  ),
  pick as (
    select * from staged
     where (v_stage = 'first' and first_at is null)
        or (v_stage = 'care' and esc_on and first_at is not null
            and first_at <= v_now - make_interval(mins => care_min)
            and care_at is null
            and (to_care or has_care))
        or (v_stage = 'fam2' and esc_on and first_at is not null
            and first_at <= v_now - make_interval(mins => fam_min)
            and fam_at is null
            and (has_family or to_care))
  ),
  ins as (
    insert into public.ansim_push_sent (room_id, day, slot)
    select p.room, v_today,
           case when v_stage = 'care' then 'care:' || p.sid
                when v_stage = 'fam2' then 'fam:' || p.sid
                else p.sid end
      from pick p
    on conflict (room_id, day, slot) do nothing
    returning room_id, slot
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'room', p.room,
           'slot', p.sid,
           'label', p.label,
           'elder', p.elder,
           'noname', p.noname,
           'nonameCare', p.noname_care,
           'toCare', p.to_care,
           'stage', v_stage,
           'dueAt', to_char(p.due_at at time zone 'Asia/Seoul', 'HH24:MI'),
           'mins', greatest(0, round(extract(epoch from (v_now - p.due_at)) / 60))::int,
           'subs', (select count(*) from public.ansim_push_subs ps
                     where ps.room_id = p.room
                       and (ps.role = 'family' or (p.to_care and ps.role = 'caregiver')))
         ) order by p.due_at), '[]'::jsonb)
    into v_out
    from pick p
    join ins i on i.room_id = p.room
              and i.slot = case when v_stage = 'care' then 'care:' || p.sid
                                when v_stage = 'fam2' then 'fam:' || p.sid
                                else p.sid end;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;
revoke all on function public.ansim_push_due2(text, integer, integer) from public, anon, authenticated;
grant execute on function public.ansim_push_due2(text, integer, integer) to service_role;

-- ------------------------------------------------------------
-- [4] 「오늘 기록 0건」 안부 확인 — 하루 한 번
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
  due as (
    select c.* from cfg c
     where c.on_
       and c.rx_stop !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       and case when c.at_ ~ '^[0-9]{1,2}:[0-9]{2}$'
                then v_nowm >= least(split_part(c.at_, ':', 1)::int, 23) * 60 + least(split_part(c.at_, ':', 2)::int, 59)
                else v_nowm >= 720 end
       -- 조용한 시간에는 안부 알림도 쉼니다
       and not (
         c.quiet_on
         and c.quiet_from ~ '^[0-9]{1,2}:[0-9]{2}$' and c.quiet_to ~ '^[0-9]{1,2}:[0-9]{2}$'
         and (least(split_part(c.quiet_from, ':', 1)::int, 23) * 60 + least(split_part(c.quiet_from, ':', 2)::int, 59))
          <> (least(split_part(c.quiet_to, ':', 1)::int, 23) * 60 + least(split_part(c.quiet_to, ':', 2)::int, 59))
         and case when (least(split_part(c.quiet_from, ':', 1)::int, 23) * 60 + least(split_part(c.quiet_from, ':', 2)::int, 59))
                     < (least(split_part(c.quiet_to, ':', 1)::int, 23) * 60 + least(split_part(c.quiet_to, ':', 2)::int, 59))
                  then v_nowm >= (least(split_part(c.quiet_from, ':', 1)::int, 23) * 60 + least(split_part(c.quiet_from, ':', 2)::int, 59))
                   and v_nowm <  (least(split_part(c.quiet_to, ':', 1)::int, 23) * 60 + least(split_part(c.quiet_to, ':', 2)::int, 59))
                  else v_nowm >= (least(split_part(c.quiet_from, ':', 1)::int, 23) * 60 + least(split_part(c.quiet_from, ':', 2)::int, 59))
                    or v_nowm <  (least(split_part(c.quiet_to, ':', 1)::int, 23) * 60 + least(split_part(c.quiet_to, ':', 2)::int, 59))
             end
       )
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
-- [5] 밤사이 놓친 약 요약 — 조용한 시간이 끝난 뒤 한 번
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
           coalesce((public.ansim_cfg_at(s.room, array['push', 'noname']))::text::boolean, false)     as noname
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
  ),
  win as (
    -- 조용한 시간이 끝난 뒤 3시간 안에만 (하루 한 번)
    select o.* from ok o
     where o.a <> o.b
       and ((v_nowm - o.b + 1440) % 1440) between 0 and 180
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'room', w.room, 'elder', w.elder, 'noname', w.noname,
           'from', to_char((v_today - case when w.a > w.b then 1 else 0 end)::timestamp + make_interval(mins => w.a), 'HH24:MI'),
           'to', to_char(v_today::timestamp + make_interval(mins => w.b), 'HH24:MI')
         )), '[]'::jsonb)
    into v_out
    from win w
   where not exists (
     select 1 from public.ansim_push_sent s
      where s.room_id = w.room and s.day = v_today and s.slot = 'digest'
   );

  if v_out is not null and jsonb_array_length(v_out) > 0 then
    insert into public.ansim_push_sent (room_id, day, slot)
    select x.room, v_today, 'digest'
      from jsonb_to_recordset(v_out) as x(room text, elder text, noname boolean, "from" text, "to" text)
    on conflict (room_id, day, slot) do nothing;
  end if;

  return coalesce(v_out, '[]'::jsonb);
end;
$$;
revoke all on function public.ansim_quiet_digest() from public, anon, authenticated;
grant execute on function public.ansim_quiet_digest() to service_role;

-- ------------------------------------------------------------
-- [6] 보유 기간 정리 — 열람 기록·오래된 발송 기록·실패 구독
-- ------------------------------------------------------------
create or replace function public.ansim_v60_cleanup()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ops  integer;
  v_sent integer;
  v_subs integer;
  v_log  integer;
begin
  delete from public.ansim_ping_ops
   where op ->> 'k' = 'access'
     and (op ->> 't') ~ '^[0-9]{1,15}$'
     and (op ->> 't')::bigint < ((extract(epoch from now()) * 1000)::bigint - 2592000000);
  get diagnostics v_ops = row_count;

  delete from public.ansim_push_sent where day < ((now() at time zone 'Asia/Seoul')::date - 40);
  get diagnostics v_sent = row_count;

  delete from public.ansim_push_subs where fail_count >= 10 and (last_ok_at is null or last_ok_at < now() - interval '14 days');
  get diagnostics v_subs = row_count;

  delete from public.ansim_cron_log where at < now() - interval '7 days';
  get diagnostics v_log = row_count;

  return jsonb_build_object('accessOps', v_ops, 'pushSent', v_sent, 'deadSubs', v_subs, 'cronLog', v_log);
end;
$$;
revoke all on function public.ansim_v60_cleanup() from public, anon, authenticated;
grant execute on function public.ansim_v60_cleanup() to service_role;

commit;

-- ============================================================
-- 확인용 (선택)
-- ============================================================
-- select public.ansim_cron_status('<방>', '<열쇠>');
-- select public.ansim_push_due2('first', 15, 240);
-- select * from public.ansim_push_sent order by sent_at desc limit 20;
-- select * from public.ansim_cron_log order by at desc limit 10;
-- ============================================================
