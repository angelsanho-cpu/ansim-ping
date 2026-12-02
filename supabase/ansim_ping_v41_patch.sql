-- ============================================================
-- 안심핑 v4.1 — 보안 패치 SQL (v4.0 RLS SQL 바로 다음에 실행)
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 작성: 2026-12-02 · 앱(app.js v4.0, v=55) 수정 없이 서버만 고칩니다
-- ============================================================
--
-- ■ v4.0 SQL만 실행했을 때 남는 문제 (이 패치가 막는 것)
--   ① 열쇠 유출: 토큰이 config 기록(ops) 안에도 들어 있어서 ansim_pull 이
--      요양보호사·어르신에게도 가족(방 주인) 토큰을 그대로 내려 줍니다.
--      → 받은 사람이 방 삭제·링크 재발급·PIN 복구까지 할 수 있음
--   ② 재발급 무효: [요양보호사 재발급]은 config 기록만 보내고 서버 keys 는
--      그대로라서, 예전 링크는 계속 열리고 새 링크는 거절됩니다.
--   ③ 권한 위조: 요양보호사·어르신 토큰으로 tokens/tokenOnly 를 바꾸거나
--      방 전체 초기화(purge)를 보낼 수 있습니다.
--   ④ 무제한 쓰기: 한 번에 보내는 개수·크기, 방 만들기 속도 제한이 없습니다.
--
-- ■ 실행 순서
--   ① 기존 방을 v4.0 앱으로 한 번씩 열기  (v4.0 SQL 안내와 같음)
--   ② supabase/ansim_ping_v4_rls.sql 실행
--   ③ 이 파일(ansim_ping_v41_patch.sql) 실행  ← 같은 날 바로 이어서
--   ④ 맨 아래 [점검] 쿼리로 확인
--
-- ■ 주의
--   - v4.0 SQL 하단의 (선택) (A) "ops 안 tokens 흔적 지우기"는 실행하지 마세요.
--     앱은 config 기록 속 토큰으로 내 역할을 판단하므로, 지우면 모든 링크가
--     "링크가 만료되었어요"로 막힙니다. (이 패치는 대신 읽을 때 가립니다)
--   - SQL 실행 전에는 테이블이 공개였으므로 기존 토큰은 이미 노출됐다고 보고,
--     실행 후 가족 화면에서 [요양보호사 재발급]을 한 번 눌러 주세요.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 열쇠 갱신 시각 — 늦게 도착한 옛 기록이 새 열쇠를 덮어쓰지 않게
-- ------------------------------------------------------------
alter table public.ansim_ping_rooms
  add column if not exists keys_at bigint not null default 0;

-- ------------------------------------------------------------
-- [2] 토큰 확인 — 6자 미만·빈 열쇠는 어떤 역할로도 통과하지 않음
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
           else ''
         end
    from public.ansim_ping_rooms r
   where r.id = p_room;
$$;

-- ------------------------------------------------------------
-- [3] 역할별 토큰 가리기 (읽을 때)
--   가족      : 그대로
--   요양보호사: 어르신·요양보호사 토큰만, 가족 토큰은 '~'
--   어르신    : 어르신 토큰만, 나머지는 '~'
--   '~' 는 앱이 만드는 토큰 글자에 없고 6자 미만이라 서버 인증에 쓸 수 없습니다.
--   (빈 값이 아닌 자리표시를 넣어야 앱이 "토큰 없음"으로 보고 새로 발급하지 않습니다)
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

-- ------------------------------------------------------------
-- [4] 증분 읽기 — 역할에 맞게 토큰을 가려서 내려 줌
-- ------------------------------------------------------------
create or replace function public.ansim_pull(
  p_room  text,
  p_token text,
  p_after bigint default 0,
  p_limit integer default 300
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role   text;
  v_limit  integer;
  v_ops    jsonb;
  v_cursor bigint;
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  v_limit := greatest(1, least(coalesce(p_limit, 300), 1000));

  select coalesce(jsonb_agg(public.ansim_mask_op(x.op, v_role) order by x.seq), '[]'::jsonb),
         coalesce(max(x.seq), coalesce(p_after, 0))
    into v_ops, v_cursor
    from (select o.seq, o.op
            from public.ansim_ping_ops o
           where o.room = p_room
             and o.seq > coalesce(p_after, 0)
           order by o.seq
           limit v_limit) x;

  return jsonb_build_object('ops', v_ops, 'cursor', v_cursor);
end;
$$;

-- ------------------------------------------------------------
-- [5] 쓰기 — 역할별 제한 + 크기 제한 + 가족 재발급 시 서버 열쇠 교체
--   · 가족이 아닌 역할: config 의 tokens·tokenOnly 는 지우고 저장, purge 는 무시
--     (오류로 돌려보내면 앱 저장 대기 큐에 영원히 남으므로 조용히 걸러 냅니다)
--   · 한 번에 300건, 1건 300KB, 방 하나 50,000건까지
--   · 가족이 보낸 config 에 올바른 tokens 가 있으면 keys 를 그 값으로 교체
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
    on conflict (room, op_id) do nothing;
    get diagnostics v_c = row_count;
    v_n := v_n + v_c;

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

-- ------------------------------------------------------------
-- [6] 방 만들기 — 전체 1분에 30개까지 (스팸 방 폭주 방지)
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
          'f', coalesce(p_keys->>'f', '')
        );

  if coalesce(ks->>'s', '') !~ '^[a-z0-9]{6,40}$'
     or coalesce(ks->>'c', '') !~ '^[a-z0-9]{6,40}$'
     or coalesce(ks->>'f', '') !~ '^[a-z0-9]{6,40}$' then
    raise exception 'weak keys' using errcode = '22023';
  end if;

  insert into public.ansim_ping_rooms (id, ops, keys, keys_at)
  values (p_room, '[]'::jsonb, ks, 0)
  on conflict (id) do nothing;

  return found;
end;
$$;

-- ------------------------------------------------------------
-- [7] 권한 — 새 함수는 내부용, 공개 RPC 는 v4.0 과 같음
-- ------------------------------------------------------------
revoke all on function public.ansim_mask_op(jsonb, text)               from public;
revoke all on function public.ansim_role(text, text)                   from public;
revoke all on function public.ansim_pull(text, text, bigint, integer)  from public;
revoke all on function public.ansim_push(text, text, jsonb)            from public;
revoke all on function public.ansim_create_room(text, jsonb)           from public;

grant execute on function public.ansim_pull(text, text, bigint, integer) to anon, authenticated;
grant execute on function public.ansim_push(text, text, jsonb)           to anon, authenticated;
grant execute on function public.ansim_create_room(text, jsonb)          to anon, authenticated;

commit;

-- ============================================================
-- [점검] 실행 후 SQL Editor 에서 확인
-- ============================================================
-- (1) 열쇠가 비었거나 짧은 방 — 0 이어야 정상 (있으면 그 방을 가족 링크로 한 번 열기)
-- select id from public.ansim_ping_rooms
--  where coalesce(keys->>'s','') !~ '^[a-z0-9]{6,40}$'
--     or coalesce(keys->>'c','') !~ '^[a-z0-9]{6,40}$'
--     or coalesce(keys->>'f','') !~ '^[a-z0-9]{6,40}$';
--
-- (2) 가리기 확인 — 요양보호사 역할로 본 config 에 가족 토큰이 '~' 인지
-- select public.ansim_mask_op(op, 'caregiver')#>'{v,tokens}'
--   from public.ansim_ping_ops
--  where op->>'k' = 'config' and (op->'v') ? 'tokens'
--  order by seq desc limit 3;
--
-- (3) 재발급 확인 — 가족 화면에서 [요양보호사 재발급] 후 keys_at 이 바뀌는지
-- select id, keys_at, updated_at from public.ansim_ping_rooms
--  order by updated_at desc limit 5;
