-- =====================================================================
-- 안심핑 v7.0 서버 업데이트 — 사람별 초대 명부 (2026-12-11)
--   v65_update.sql 다음에 실행하세요. 여러 번 실행해도 안전합니다(같은 이름·같은 인자로 교체).
--
-- ■ 무엇이 바뀌나
--   [1] ansim_role   : 명부(keys.people)에 있는 열쇠면 그 사람의 역할(family·caregiver·view)을 돌려줍니다.
--                      명부에서 빠진 열쇠는 즉시 '' → 읽기·쓰기 모두 거절(= 회수).
--   [2] ansim_push   : 가족이 보낸 config 의 v.people(배열)로 keys.people 을 맞춥니다.
--                      · 열쇠 형식 ^[a-z0-9]{6,40}$, 역할 view|care|caregiver|family, 최대 8명
--                      · 형식이 하나라도 틀리면 통째로 무시(기존 명부 유지)
--                      · 오래된 기기(폰 시계가 뒤인 기록)가 새 명부를 덮지 못하게 people_at 로 순서 확인
--                      · ★ 예전 앱(v7.0 이하)이 열쇠를 재발급해도 명부를 지우지 않습니다(keys.people 유지)
--                      · 가족이 아닌 역할이 보낸 config 의 people 은 저장 전에 지웁니다(명부 변조 차단)
--   [3] ansim_mask_op: ★ 기획안 보완 — 명부에는 가족 역할 사람의 열쇠도 들어 있으므로,
--                      가족이 아닌 모든 역할(요양보호사·어르신·보기)에게 v.people 을 통째로 지워서 보냅니다.
--                      (기획안은 보기 역할만 지우라고 했지만, 그러면 요양보호사가 가족 열쇠를 읽어 권한이 올라감)
--   [4] ansim_room   : 응답에 people:true 를 더해, 앱이 '서버가 명부를 아는지' 확인한 뒤에만 [끊기]를 보여 주게 합니다.
--
-- ■ 되돌리기: v65_update.sql(ansim_push) · v63_update.sql(ansim_role·ansim_mask_op) · v4_rls.sql(ansim_room) 재실행.
--   keys.people 이 남아 있어도 예전 함수는 무시하므로 동작에 영향 없음.
-- ■ 실행 전: 관리자 백업(ansim_backup) 스냅샷을 먼저 떠 두세요.
-- =====================================================================

begin;

-- ------------------------------------------------------------
-- [0] 명부 정리 도우미 — 앱이 보낸 배열을 {열쇠:{n,r}} 로. 형식이 틀리면 null(= 바꾸지 않음)
-- ------------------------------------------------------------
create or replace function public.ansim_people_norm(p_people jsonb)
returns jsonb
language plpgsql
immutable
set search_path = public
as $$
declare
  e   jsonb;
  t   text;
  r   text;
  out jsonb := '{}'::jsonb;
begin
  if jsonb_typeof(p_people) is distinct from 'array' then return null; end if;
  if jsonb_array_length(p_people) > 8 then return null; end if;
  for e in select x.value from jsonb_array_elements(p_people) as x(value) loop
    if jsonb_typeof(e) is distinct from 'object' then return null; end if;
    t := coalesce(e->>'t', '');
    r := coalesce(e->>'r', '');
    if t !~ '^[a-z0-9]{6,40}$' then return null; end if;
    r := case r when 'care' then 'caregiver' when 'caregiver' then 'caregiver'
                when 'view' then 'view' when 'family' then 'family' else '' end;
    if r = '' then return null; end if;
    if out ? t then return null; end if;   -- 같은 열쇠 두 번 → 거절
    out := out || jsonb_build_object(t, jsonb_build_object('n', left(coalesce(e->>'n', ''), 30), 'r', r));
  end loop;
  return out;
end;
$$;

revoke all on function public.ansim_people_norm(jsonb) from public, anon, authenticated;

-- ------------------------------------------------------------
-- [1] 토큰 확인 — 역할 열쇠(s·c·f·v) 다음에 명부 확인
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
           when jsonb_typeof(r.keys->'people') = 'object'
                and p_token ~ '^[a-z0-9]{6,40}$'
                and coalesce(r.keys#>>array['people', p_token, 'r'], '') in ('family', 'caregiver', 'view')
             then r.keys#>>array['people', p_token, 'r']
           else ''
         end
    from public.ansim_ping_rooms r
   where r.id = p_room;
$$;

revoke all on function public.ansim_role(text, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ansim_role(text, text) to service_role;
  end if;
end $$;

-- ------------------------------------------------------------
-- [2] 쓰기 — v65 의 ansim_push 와 같고, 명부 처리 3곳만 더했습니다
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
  v_pp   jsonb;
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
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
        -- v7.0 명부(people)도 가족만 — 다른 역할이 보낸 명부는 저장 전에 지웁니다
        v_op := ((x #- '{v,tokens}') #- '{v,tokenOnly}') #- '{v,people}';
        if v_role = 'caregiver' then
          v_op := jsonb_set(v_op, '{v}',
                    (v_op->'v') - array['elder','slots','prn','rx','pause','famMsg','pin',
                                        'pharmacy','selfcare','care','invite','alarm',
                                        'careNotes','medPhoto','vitals','caution']);
        end if;
      end if;
    end if;

    v_seq := null;
    insert into public.ansim_ping_ops (room, op_id, op)
    values (p_room, v_op->>'id', v_op)
    on conflict (room, op_id) do nothing
    returning seq into v_seq;
    get diagnostics v_c = row_count;
    v_n := v_n + v_c;

    if v_c = 1 and v_role = 'family' and v_k = 'purge' then
      delete from public.ansim_ping_ops o
       where o.room = p_room
         and o.seq < v_seq
         and coalesce(o.op->>'k', '') not in ('config', 'consent');
    end if;

    if v_c = 1 and v_role = 'family' and v_k = 'config' then
      v_now := (extract(epoch from clock_timestamp()) * 1000)::bigint;
      v_t   := case when coalesce(x->>'t', '') ~ '^[0-9]{1,15}$' then (x->>'t')::bigint else 0 end;
      v_t   := least(v_t, v_now);

      -- 열쇠 재발급 → keys 교체 (v 는 v63 처럼 유지, ★ v7.0 명부·명부 시각도 유지)
      if jsonb_typeof(x#>'{v,tokens}') = 'object' then
        v_tk := x#>'{v,tokens}';
        if coalesce(v_tk->>'s', '') ~ '^[a-z0-9]{6,40}$'
           and coalesce(v_tk->>'c', '') ~ '^[a-z0-9]{6,40}$'
           and coalesce(v_tk->>'f', '') ~ '^[a-z0-9]{6,40}$' then
          update public.ansim_ping_rooms r
             set keys    = jsonb_build_object(
                             's', v_tk->>'s', 'c', v_tk->>'c', 'f', v_tk->>'f',
                             'v', case when coalesce(v_tk->>'v', '') ~ '^[a-z0-9]{6,40}$'
                                       then v_tk->>'v'
                                       else coalesce(r.keys->>'v', '') end)
                           || case when jsonb_typeof(r.keys->'people') = 'object'
                                   then jsonb_build_object('people', r.keys->'people',
                                                           'people_at', coalesce(r.keys->'people_at', '0'::jsonb))
                                   else '{}'::jsonb end,
                 keys_at = v_t
           where r.id = p_room
             and r.keys_at <= v_t;
        end if;
      end if;

      -- v7.0 명부 → keys.people (형식이 틀리면 null 이라 아무것도 안 바뀜)
      if x#>'{v,people}' is not null then
        v_pp := public.ansim_people_norm(x#>'{v,people}');
        if v_pp is not null then
          update public.ansim_ping_rooms r
             set keys = coalesce(r.keys, '{}'::jsonb)
                        || jsonb_build_object('people', v_pp, 'people_at', v_t)
           where r.id = p_room
             and coalesce((r.keys->>'people_at')::bigint, 0) <= v_t;
        end if;
      end if;
    end if;
  end loop;

  update public.ansim_ping_rooms r
     set updated_at = now()
   where r.id = p_room;

  return v_n;
end;
$$;

-- ------------------------------------------------------------
-- [3] 읽을 때 가리기 — v63 그대로 + ★ 가족이 아닌 모든 역할에게 v.people 제거
-- ------------------------------------------------------------
create or replace function public.ansim_mask_op(p_op jsonb, p_role text)
returns jsonb
language sql
immutable
set search_path = public
as $$
  with o as (
    select case
             when p_role <> 'family'
                  and coalesce(p_op->>'k', '') = 'config'
                  and jsonb_typeof(p_op->'v') = 'object'
               then p_op #- '{v,people}'
             else p_op
           end as op
  )
  select case
    when p_role = 'family' then o.op
    when coalesce(o.op->>'k', '') <> 'config' then o.op
    when jsonb_typeof(o.op->'v') is distinct from 'object' then o.op
    when jsonb_typeof(o.op#>'{v,tokens}') is distinct from 'object' then o.op
    when p_role = 'view' then jsonb_set(
           o.op, '{v,tokens}',
           jsonb_build_object(
             's', case when coalesce(o.op#>>'{v,tokens,s}', '') = '' then '' else '~' end,
             'c', case when coalesce(o.op#>>'{v,tokens,c}', '') = '' then '' else '~' end,
             'f', case when coalesce(o.op#>>'{v,tokens,f}', '') = '' then '' else '~' end,
             'v', coalesce(o.op#>>'{v,tokens,v}', '')
           ))
    else jsonb_set(
           o.op, '{v,tokens}',
           jsonb_build_object(
             's', case when p_role = 'senior' then coalesce(o.op#>>'{v,tokens,s}', '')
                       when coalesce(o.op#>>'{v,tokens,s}', '') = '' then ''
                       else '~' end,
             'c', case when p_role = 'caregiver' then coalesce(o.op#>>'{v,tokens,c}', '')
                       when coalesce(o.op#>>'{v,tokens,c}', '') = '' then ''
                       else '~' end,
             'f', case when coalesce(o.op#>>'{v,tokens,f}', '') = '' then '' else '~' end
           ))
  end
  from o;
$$;

revoke all on function public.ansim_mask_op(jsonb, text) from public, anon, authenticated;

-- ------------------------------------------------------------
-- [4] 방 확인 — people:true (서버가 명부를 안다는 표시, 비밀 아님)
-- ------------------------------------------------------------
create or replace function public.ansim_room(p_room text, p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$' then
    return jsonb_build_object('exists', false, 'mode', '', 'people', true);
  end if;
  if not exists (select 1 from public.ansim_ping_rooms r where r.id = p_room) then
    return jsonb_build_object('exists', false, 'mode', '', 'people', true);
  end if;
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  return jsonb_build_object('exists', true, 'mode', v_role, 'people', true);
end;
$$;

revoke all on function public.ansim_room(text, text) from public;
grant execute on function public.ansim_room(text, text) to anon, authenticated;

commit;

notify pgrst, 'reload schema';

-- =====================================================================
-- 확인용 (선택)
-- (1) 명부가 있는 방:  select id, keys->'people' from public.ansim_ping_rooms where keys ? 'people';
-- (2) 끊은 열쇠:       select public.ansim_room('<방>', '<끊은 열쇠>');   -- mode '' 이어야 정상
-- =====================================================================
