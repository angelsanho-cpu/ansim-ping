-- =====================================================================
-- 안심핑 v6.5 서버 업데이트 (2026-12-05)
--   v63_update.sql 다음에 실행하세요. 여러 번 실행해도 안전합니다.
--   [1] 쓰기(ansim_push): 요양보호사 링크로는 가족 전용 설정이 바뀌지 않게 서버에서도 막습니다.
--       (v63 의 ansim_push 와 같고, 요양보호사 설정 거르기 한 곳만 더했습니다)
--   문의 관리자 보안은 별도 파일 support_admin_v2.sql 입니다.
-- =====================================================================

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
        -- v6.5 요양보호사는 가족만 정하는 설정(성함·약 시간·필요시 약·처방·입원 기간·가족 한마디·
        --      알림 단계·잠금·약국·초대·알람)을 바꿀 수 없습니다. 화면에서 숨긴 것을 서버에서도 막습니다.
        --      (약포지 번호·요양보호사 이름·푸시처럼 요양보호사가 쓰는 칸은 그대로 받습니다)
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

notify pgrst, 'reload schema';
