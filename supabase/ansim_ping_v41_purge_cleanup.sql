-- ============================================================
-- 안심핑 v4.1 — (선택) [방 초기화] 때 서버 기록도 실제로 지우기
-- 실행 위치: ansim_ping_v41_patch.sql 을 실행한 뒤, Supabase SQL Editor
-- 작성: 2026-12-02
-- ============================================================
--
-- ■ 왜 따로 두었나
--   ansim_ping_v41_patch.sql 의 ansim_push 는 purge 를 '행 하나 추가'로만 저장합니다.
--   그래서 화면(모든 기기)은 비워지지만, 서버 ansim_ping_ops 에는 지운 기록이 남습니다.
--   건강정보 보관기간·삭제 요청을 지키려면 실제 삭제가 필요합니다.
--   다만 되돌릴 수 없는 동작이라, 검토된 패치 파일은 한 줄도 바꾸지 않고
--   원하실 때만 이 파일을 이어서 실행하도록 따로 두었습니다.
--
-- ■ 이 파일이 하는 일 (함수 하나만 교체)
--   가족 토큰으로 purge 가 들어온 순간, 그 방의 기록 행을 실제로 delete 합니다.
--     · purge 행은 남김  → 다른 기기·새 기기가 '초기화'를 받아 화면을 비웁니다
--     · config 행은 남김 → 이름·약 시간·PIN·초대 열쇠가 유지되어 링크가 끊기지 않습니다
--   역할 확인·건수 제한·크기 제한·keys 갱신 등 다른 쓰기 경로는 v41_patch 와 같습니다.
--
-- ■ 실행 후 확인
--   (1) 가족 화면에서 [방 초기화] → 다른 기기 화면도 비워지는지
--   (2) SQL Editor: select count(*) from public.ansim_ping_ops where room = '<방번호>';
--       → config·purge 몇 행만 남으면 정상
-- ============================================================

begin;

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
  v_seq  bigint;   -- (선택 패치) 방금 들어간 purge 행 번호
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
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

    insert into public.ansim_ping_ops (room, op_id, op)
    values (p_room, v_op->>'id', v_op)
    on conflict (room, op_id) do nothing
    returning seq into v_seq;
    get diagnostics v_c = row_count;
    v_n := v_n + v_c;

    -- (선택 패치) 가족이 방 초기화(purge)를 보내면 서버 기록도 실제로 지웁니다.
    --   · purge 행은 남깁니다 → 다른 기기가 이 초기화를 받아 화면을 비웁니다(seq).
    --   · config 행은 남깁니다 → 설정·초대 열쇠가 유지되어 링크가 끊기지 않습니다.
    if v_c = 1 and v_role = 'family' and v_k = 'purge' then
      delete from public.ansim_ping_ops o
       where o.room = p_room
         and o.seq < v_seq
         and coalesce(o.op->>'k', '') <> 'config';
    end if;

    -- 가족 화면의 [요양보호사 재발급]·열쇠 발급을 서버 keys 에 반영
    if v_c = 1 and v_role = 'family' and v_k = 'config'
       and jsonb_typeof(x#>'{v,tokens}') = 'object' then
      v_tk := x#>'{v,tokens}';
      v_t  := case when coalesce(x->>'t', '') ~ '^[0-9]{1,15}$' then (x->>'t')::bigint else 0 end;
      if coalesce(v_tk->>'s', '') ~ '^[a-z0-9]{6,40}$'
         and coalesce(v_tk->>'c', '') ~ '^[a-z0-9]{6,40}$'
         and coalesce(v_tk->>'f', '') ~ '^[a-z0-9]{6,40}$' then
        update public.ansim_ping_rooms r
           set keys    = jsonb_build_object('s', v_tk->>'s', 'c', v_tk->>'c', 'f', v_tk->>'f'),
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

-- 권한은 ansim_ping_v41_patch.sql 과 같게 유지합니다 (함수 재정의 뒤 다시 지정)
revoke all on function public.ansim_push(text, text, jsonb) from public;
grant execute on function public.ansim_push(text, text, jsonb) to anon, authenticated;

commit;
