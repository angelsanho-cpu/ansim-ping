-- ============================================================
-- 안심핑 v6.3 — 출시 직전 대규모 업데이트 (v61 다음에 실행)
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 실행 순서: … v56_hardening → v59_update → v60_update → v61_update → **이 파일** (마지막)
-- 작성: 2026-12-05 · 대상: app.js v6.3 · Edge Function ansim-push (변경 없음)
-- ============================================================
--
-- ■ 왜 필요한가
--   1) 보기 전용('보기 열쇠')을 **서버에서도** 막습니다.
--      v6.2까지는 화면에서만 막아서, 열쇠를 아는 사람이 앱을 고치면 기록을 바꿀 수 있었습니다.
--      이제 방 열쇠에 'v'(view)를 하나 더 두고, 이 열쇠로는 쓰기(ansim_push)가 거절됩니다.
--      → 기존 방은 가족이 앱을 열면 v 열쇠가 자동으로 발급됩니다(가족 링크는 그대로).
--   2) 입원·외박(쉬는 기간)에는 약 칸이 없는 날로 계산합니다.
--      → ansim_slots_for_day 가 쉬는 기간이면 빈 결과를 돌려주므로,
--        단계 알림·안부 확인·밤사이 요약이 모두 자동으로 멈춥니다(함수 3개를 고칠 필요 없음).
--   3) 열쇠를 교체할 때 'v' 열쇠를 지우지 않습니다(요양보호사 재발급 등).
--   4) 보기 열쇠로 읽을 때는 다른 역할 열쇠를 절대 주지 않습니다.
--
-- ■ 안전장치
--   - 함수 5개(ansim_role·ansim_create_room·ansim_push·ansim_slots_for_day·ansim_mask_op) 교체.
--     표·기록은 그대로이고, 모두 기존과 같은 이름·같은 인자입니다.
--   - 되돌리기: v48_keys_clock.sql 의 [2] ansim_push, v41_patch.sql 의 ansim_role·ansim_create_room·ansim_mask_op,
--     v61_update.sql 의 ansim_slots_for_day 를 다시 실행하면 v6.2 동작으로 돌아갑니다.
--   - v 열쇠가 없는 방(기존)은 지금과 똑같이 동작합니다(v 역할만 추가).
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 토큰 확인 — 'view'(보기 열쇠) 역할 추가
--     길이 검사(6~64)는 v4.1과 같습니다. '~' 자리표시는 길이 1이라 통과하지 못합니다.
-- ------------------------------------------------------------
create or replace function public.ansim_role(p_room text, p_token text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
           when p_token is null or length(p_token) < 6 or length(p_token) > 64 then ''
           when length(coalesce(r.keys->>'f', '')) >= 6 and p_token = r.keys->>'f' then 'family'
           when length(coalesce(r.keys->>'c', '')) >= 6 and p_token = r.keys->>'c' then 'caregiver'
           when length(coalesce(r.keys->>'s', '')) >= 6 and p_token = r.keys->>'s' then 'senior'
           when length(coalesce(r.keys->>'v', '')) >= 6 and p_token = r.keys->>'v' then 'view'
           else ''
         end
    from public.ansim_ping_rooms r
   where r.id = p_room;
$$;

revoke all on function public.ansim_role(text, text) from public, anon, authenticated;

-- ------------------------------------------------------------
-- [2] 방 만들기 — 'v'(보기 열쇠)도 함께 저장
--     v 열쇠는 없어도 됩니다(예전 앱). 있으면 형식 검사를 합니다.
-- ------------------------------------------------------------
create or replace function public.ansim_create_room(p_room text, p_keys jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  ks jsonb;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$' then
    raise exception 'bad room id' using errcode = '22023';
  end if;

  if (select count(*) from public.ansim_ping_rooms r
       where r.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'too many new rooms, try later' using errcode = '54000';
  end if;

  ks := jsonb_build_object(
          's', coalesce(p_keys->>'s', ''),
          'c', coalesce(p_keys->>'c', ''),
          'f', coalesce(p_keys->>'f', ''),
          'v', coalesce(p_keys->>'v', '')
        );

  if coalesce(ks->>'s', '') !~ '^[a-z0-9]{6,40}$'
     or coalesce(ks->>'c', '') !~ '^[a-z0-9]{6,40}$'
     or coalesce(ks->>'f', '') !~ '^[a-z0-9]{6,40}$'
     or (coalesce(ks->>'v', '') <> '' and ks->>'v' !~ '^[a-z0-9]{6,40}$') then
    raise exception 'weak keys' using errcode = '22023';
  end if;

  insert into public.ansim_ping_rooms (id, ops, keys, keys_at)
  values (p_room, '[]'::jsonb, ks, 0)
  on conflict (id) do nothing;

  return found;
end;
$$;

revoke all on function public.ansim_create_room(text, jsonb) from public;
grant execute on function public.ansim_create_room(text, jsonb) to anon, authenticated;

-- ------------------------------------------------------------
-- [3] 쓰기 — 보기 열쇠(view)는 거절, 열쇠 교체 때 v 열쇠는 유지
--     (v48_keys_clock.sql 의 ansim_push 를 기반으로 두 곳만 바꿨습니다)
-- ------------------------------------------------------------
create or replace function public.ansim_push(
  p_room  text,
  p_token text,
  p_ops   jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_n    integer := 0;
  v_c    integer;
  v_cnt  bigint;
  x      jsonb;
  v_op   jsonb;
  v_k    text;
  v_tk   jsonb;
  v_t    bigint;
  v_now  bigint;
  v_seq  bigint;
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  -- v6.3 보기 열쇠는 읽기만 — 화면을 고쳐도 서버가 거절합니다.
  --   (앱은 이 message 를 보고 '보기 전용'으로 안내합니다. errcode 42501 은 PostgREST 가 403으로 돌려줍니다)
  if v_role = 'view' then
    raise exception 'read-only token' using errcode = '42501';
  end if;
  if jsonb_typeof(p_ops) is distinct from 'array' then
    raise exception 'p_ops must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_ops) > 300 then
    raise exception 'too many ops' using errcode = '22023';
  end if;

  select count(*) into v_cnt from public.ansim_ping_ops o where o.room = p_room;
  if v_cnt >= 50000 then
    raise exception 'room is full' using errcode = '54000';
  end if;

  for x in select e.value from jsonb_array_elements(p_ops) as e(value) loop
    continue when jsonb_typeof(x) is distinct from 'object';
    continue when coalesce(x->>'id', '') = '' or length(x->>'id') > 80;
    continue when octet_length(x::text) > 300000;

    v_k  := coalesce(x->>'k', '');
    v_op := x;

    if v_role <> 'family' then
      continue when v_k = 'purge';
      if v_k = 'config' and jsonb_typeof(x->'v') = 'object' then
        v_op := (x #- '{v,tokens}') #- '{v,tokenOnly}';
      end if;
    end if;

    v_seq := null;
    insert into public.ansim_ping_ops (room, op_id, op)
    values (p_room, v_op->>'id', v_op)
    on conflict (room, op_id) do nothing
    returning seq into v_seq;
    get diagnostics v_c = row_count;
    v_n := v_n + v_c;

    -- 가족의 방 초기화(purge): 그 앞의 기록 행을 실제로 지움
    if v_c = 1 and v_role = 'family' and v_k = 'purge' then
      delete from public.ansim_ping_ops o
       where o.room = p_room
         and o.seq < v_seq
         and coalesce(o.op->>'k', '') not in ('config', 'consent');
    end if;

    -- 가족의 열쇠 발급·재발급 → 서버 keys 교체 (v6.3: 보기 열쇠 v 는 지우지 않음)
    if v_c = 1 and v_role = 'family' and v_k = 'config'
       and jsonb_typeof(x#>'{v,tokens}') = 'object' then
      v_tk  := x#>'{v,tokens}';
      v_now := (extract(epoch from clock_timestamp()) * 1000)::bigint;
      v_t   := case when coalesce(x->>'t', '') ~ '^[0-9]{1,15}$' then (x->>'t')::bigint else 0 end;
      v_t   := least(v_t, v_now);   -- v4.8: 폰 시계가 미래여도 서버 시각까지만 인정
      if coalesce(v_tk->>'s', '') ~ '^[a-z0-9]{6,40}$'
         and coalesce(v_tk->>'c', '') ~ '^[a-z0-9]{6,40}$'
         and coalesce(v_tk->>'f', '') ~ '^[a-z0-9]{6,40}$' then
        update public.ansim_ping_rooms r
           set keys    = jsonb_build_object(
                           's', v_tk->>'s', 'c', v_tk->>'c', 'f', v_tk->>'f',
                           'v', case when coalesce(v_tk->>'v', '') ~ '^[a-z0-9]{6,40}$'
                                     then v_tk->>'v'
                                     else coalesce(r.keys->>'v', '') end),
               keys_at = v_t
         where r.id = p_room
           and r.keys_at <= v_t;
      end if;
    end if;
  end loop;

  update public.ansim_ping_rooms r
     set updated_at = now()
   where r.id = p_room;

  return v_n;
end;
$$;

revoke all on function public.ansim_push(text, text, jsonb) from public;
grant execute on function public.ansim_push(text, text, jsonb) to anon, authenticated;

-- ------------------------------------------------------------
-- [4] 그날의 약 칸 — 입원·외박(쉬는 기간)에는 빈 결과
--     이 함수 하나만 고치면 단계 알림(ansim_push_due2)·안부 확인(ansim_nudge_due)·
--     밤사이 요약(ansim_quiet_digest)이 모두 같은 기준으로 쉬어 갑니다.
-- ------------------------------------------------------------
create or replace function public.ansim_slots_for_day(p_room text, p_day date)
returns table (sid text, label text, mins integer, open boolean)
language sql
stable
security definer
set search_path = public
as $$
  with pause as (
    select coalesce((public.ansim_cfg_at(p_room, array['pause', 'on']))::text::boolean, false) as on_,
           coalesce(public.ansim_cfg_at(p_room, array['pause', 'from']) #>> '{}', '') as f,
           coalesce(public.ansim_cfg_at(p_room, array['pause', 'to'])   #>> '{}', '') as t
  ),
  slot_def (sid, label, ord, def_on, def_time) as (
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
            order by (case when (o.op ->> 'rt') ~ '^[0-9]{1,15}$' then (o.op ->> 'rt')::bigint
                           when (o.op ->> 't')  ~ '^[0-9]{1,15}$' then (o.op ->> 't')::bigint
                           else 0 end) desc,
                     o.seq desc
            limit 1
         ), '') not in ('true', 'skip') as open
    from raw r, pause p
   where not (
       p.on_
       and p.f ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       and p.t ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       and p_day between p.f::date and p.t::date
     )
     and r.slot_on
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
-- [5] 읽을 때 열쇠 가리기 — 보기(view)는 다른 역할 열쇠를 절대 받지 않음
--     v6.2까지는 view 역할이 없어서 문제가 없었지만, v6.3부터는 view 가 config 를 읽으므로
--     가족·요양보호사·어르신 열쇠를 모두 '~' 로 가리고 자기 열쇠(v)만 남깁니다.
-- ------------------------------------------------------------
create or replace function public.ansim_mask_op(p_op jsonb, p_role text)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case
    when p_role = 'family' then p_op
    when coalesce(p_op->>'k', '') <> 'config' then p_op
    when jsonb_typeof(p_op->'v') is distinct from 'object' then p_op
    when jsonb_typeof(p_op#>'{v,tokens}') is distinct from 'object' then p_op
    when p_role = 'view' then jsonb_set(
           p_op, '{v,tokens}',
           jsonb_build_object(
             's', case when coalesce(p_op#>>'{v,tokens,s}', '') = '' then '' else '~' end,
             'c', case when coalesce(p_op#>>'{v,tokens,c}', '') = '' then '' else '~' end,
             'f', case when coalesce(p_op#>>'{v,tokens,f}', '') = '' then '' else '~' end,
             'v', coalesce(p_op#>>'{v,tokens,v}', '')
           ))
    else jsonb_set(
           p_op, '{v,tokens}',
           jsonb_build_object(
             's', coalesce(p_op#>>'{v,tokens,s}', ''),
             'c', case when p_role = 'caregiver' then coalesce(p_op#>>'{v,tokens,c}', '')
                       when coalesce(p_op#>>'{v,tokens,c}', '') = '' then ''
                       else '~' end,
             'f', case when coalesce(p_op#>>'{v,tokens,f}', '') = '' then '' else '~' end
           ))
  end;
$$;

revoke all on function public.ansim_mask_op(jsonb, text) from public, anon, authenticated;

commit;

-- ============================================================
-- 확인용 (선택 — 실행 후 SQL Editor 에서)
-- ============================================================
-- (1) 보기 열쇠가 없는 방 (가족이 앱을 한 번 열면 발급됩니다)
-- select id from public.ansim_ping_rooms where coalesce(keys->>'v','') = '';
--
-- (2) 쉬는 기간 중 약 칸 (빈 결과여야 정상)
-- select * from public.ansim_slots_for_day('<방>', (now() at time zone 'Asia/Seoul')::date);
--
-- (3) 보기 열쇠로 쓰기 시도 → 'read-only token' 오류가 나야 정상
-- select public.ansim_push('<방>', (select keys->>'v' from public.ansim_ping_rooms where id = '<방>'), '[]'::jsonb);
-- ============================================================
