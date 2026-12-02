-- ============================================================
-- 안심핑 v4.0 — Supabase 잠금 SQL (RLS + RPC)
-- 프로젝트: gamsung-portal 과 같은 Supabase 프로젝트 재사용
-- 실행 위치: Supabase 대시보드 → SQL Editor → 아래 전체 붙여넣고 Run
-- 작성: 2026-12-02 · 대상: ansim-ping v4.0 (app.js BUILD 'v4.0')
-- ============================================================
--
-- ■ 이 SQL이 하는 일
--   1) 방의 역할 토큰(keys)을 ops 배열에서 분리해 별도 컬럼에 보관
--   2) 기록을 '행 단위'(ansim_ping_ops)로 바꿔 동시 저장 유실을 없앰
--   3) anon 키로 테이블을 직접 읽고 쓰던 권한을 회수(revoke)하고,
--      토큰을 검증하는 RPC 4~5개만 남김
--
-- ■ 실행 순서 (반드시 지켜 주세요)
--   ① 앱 v4.0을 GitHub Pages에 배포한다 (이미 배포됨)
--   ② 기존 방을 v4.0 앱으로 한 번씩 연다 → 토큰(keys)이 자동 발급된다
--   ③ 이 SQL을 실행한다 (마지막 revoke 까지)
--   ④ 확인: 아래 [확인 3] 의 curl 결과가 401 이면 정상
--
-- ■ 주의
--   - revoke 이후 v3.6 이하 앱은 동기화가 멈춥니다(기기 저장만). 반드시 ②를 먼저.
--   - 기존 방 중 토큰이 없던 방은 ②를 건너뛰면 RPC 인증을 못 합니다.
--     실행 전에 [확인 2] 로 토큰 없는 방을 먼저 확인하세요.
--   - 이 파일은 트랜잭션 하나로 묶여 있어, 중간에 오류가 나면 전부 취소됩니다.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 방 키 분리 + ops 행 단위 테이블
-- ------------------------------------------------------------
alter table public.ansim_ping_rooms
  add column if not exists keys jsonb not null default '{}'::jsonb;

comment on column public.ansim_ping_rooms.keys is
  '역할별 초대 토큰 {s:어르신, c:요양보호사, f:자녀(방 주인)} — anon 키로는 읽을 수 없게 revoke 합니다';

create table if not exists public.ansim_ping_ops (
  seq        bigint generated always as identity primary key,
  room       text not null references public.ansim_ping_rooms(id) on delete cascade,
  op_id      text not null,
  op         jsonb not null,
  created_at timestamptz not null default now(),
  unique (room, op_id)
);

comment on table public.ansim_ping_ops is
  '안심핑 기록 1건 = 행 1개 (append-only). 같은 op_id 는 서버가 무시해 동시 저장이 합쳐집니다';

create index if not exists ansim_ping_ops_room_seq on public.ansim_ping_ops (room, seq);

alter table public.ansim_ping_ops enable row level security;
-- 정책을 만들지 않습니다 → anon/authenticated 는 이 테이블에 직접 접근할 수 없습니다.
-- (아래 security definer 함수만 토큰을 확인하고 읽고 씁니다)

-- 기존 방의 마지막 config op 안에 들어 있던 tokens 를 keys 로 옮깁니다.
with last_cfg as (
  select r.id,
         (select o->'v'->'tokens'
            from jsonb_array_elements(r.ops) with ordinality as e(o, ord)
           where o->>'k' = 'config' and (o->'v') ? 'tokens'
           order by e.ord desc
           limit 1) as tokens
    from public.ansim_ping_rooms r
)
update public.ansim_ping_rooms r
   set keys = jsonb_build_object(
         's', coalesce(c.tokens->>'s', ''),
         'c', coalesce(c.tokens->>'c', ''),
         'f', coalesce(c.tokens->>'f', '')
       )
  from last_cfg c
 where c.id = r.id
   and c.tokens is not null
   and (r.keys is null or r.keys = '{}'::jsonb);

-- 기존 ops 배열 → 행 단위로 이관 (이미 있는 op_id 는 건너뜀)
insert into public.ansim_ping_ops (room, op_id, op, created_at)
select r.id,
       o->>'id',
       o,
       coalesce(to_timestamp((o->>'t')::double precision / 1000), r.created_at, now())
  from public.ansim_ping_rooms r,
       jsonb_array_elements(r.ops) as o
 where o->>'id' is not null
on conflict (room, op_id) do nothing;

-- ------------------------------------------------------------
-- [2] 토큰 확인 함수 (내부용)
-- ------------------------------------------------------------
create or replace function public.ansim_role(p_room text, p_token text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
           when p_token is null or length(p_token) < 4 then ''
           when p_token = coalesce(r.keys->>'s', '') then 'senior'
           when p_token = coalesce(r.keys->>'c', '') then 'caregiver'
           when p_token = coalesce(r.keys->>'f', '') then 'family'
           else ''
         end
    from public.ansim_ping_rooms r
   where r.id = p_room;
$$;

-- ------------------------------------------------------------
-- [3] RPC — 방 확인 / 증분 읽기 / 쓰기 / 방 만들기 / 방 지우기
-- ------------------------------------------------------------

-- 방 존재 + 내 토큰의 역할 (mode 가 '' 이면 토큰 불일치)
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
    return jsonb_build_object('exists', false, 'mode', '');
  end if;
  if not exists (select 1 from public.ansim_ping_rooms r where r.id = p_room) then
    return jsonb_build_object('exists', false, 'mode', '');
  end if;
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  return jsonb_build_object('exists', true, 'mode', v_role);
end;
$$;

-- 증분 읽기: p_after(마지막 seq) 이후 것만. {ops:[...], cursor:n}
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

  select coalesce(jsonb_agg(x.op order by x.seq), '[]'::jsonb),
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

-- 쓰기: 토큰 확인 + 같은 op_id 는 서버가 무시(원자적) → 동시 저장 유실 없음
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
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if jsonb_typeof(p_ops) <> 'array' then
    raise exception 'p_ops must be an array' using errcode = '22023';
  end if;

  insert into public.ansim_ping_ops (room, op_id, op)
  select p_room, x->>'id', x
    from jsonb_array_elements(p_ops) as x
   where x->>'id' is not null
  on conflict (room, op_id) do nothing;

  get diagnostics v_n = row_count;

  update public.ansim_ping_rooms r
     set updated_at = now()
   where r.id = p_room;

  return v_n;
end;
$$;

-- 방 만들기: 이미 있으면 false (남의 방 키를 덮어쓰지 않음)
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

  ks := jsonb_build_object(
          's', coalesce(p_keys->>'s', ''),
          'c', coalesce(p_keys->>'c', ''),
          'f', coalesce(p_keys->>'f', '')
        );

  if length(ks->>'s') < 6 or length(ks->>'c') < 6 or length(ks->>'f') < 6 then
    raise exception 'weak keys' using errcode = '22023';
  end if;

  insert into public.ansim_ping_rooms (id, ops, keys)
  values (p_room, '[]'::jsonb, ks)
  on conflict (id) do nothing;

  return found;   -- 실제로 새로 만든 경우에만 true
end;
$$;

-- 방 지우기: 방 주인(자녀 토큰)만. 기록·방 행을 함께 지웁니다.
create or replace function public.ansim_delete_room(p_room text, p_token text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role <> 'family' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  delete from public.ansim_ping_ops o where o.room = p_room;
  delete from public.ansim_ping_rooms r where r.id = p_room;
  return true;
end;
$$;

-- ------------------------------------------------------------
-- [4] 권한 정리 — 여기서부터 익명 키의 테이블 직접 접근이 막힙니다
-- ------------------------------------------------------------
drop policy if exists ansim_public_all on public.ansim_ping_rooms;

revoke all on public.ansim_ping_rooms from anon, authenticated;
revoke all on public.ansim_ping_ops   from anon, authenticated;

revoke all on function public.ansim_role(text, text)                       from public;
revoke all on function public.ansim_room(text, text)                       from public;
revoke all on function public.ansim_pull(text, text, bigint, integer)      from public;
revoke all on function public.ansim_push(text, text, jsonb)                from public;
revoke all on function public.ansim_create_room(text, jsonb)               from public;
revoke all on function public.ansim_delete_room(text, text)                from public;

grant execute on function public.ansim_room(text, text)                  to anon, authenticated;
grant execute on function public.ansim_pull(text, text, bigint, integer) to anon, authenticated;
grant execute on function public.ansim_push(text, text, jsonb)           to anon, authenticated;
grant execute on function public.ansim_create_room(text, jsonb)          to anon, authenticated;
grant execute on function public.ansim_delete_room(text, text)           to anon, authenticated;

commit;

-- ============================================================
-- [확인 1] 방·기록 수 (SQL Editor)
-- ============================================================
-- select (select count(*) from public.ansim_ping_rooms) as rooms,
--        (select count(*) from public.ansim_ping_ops)   as ops,
--        (select count(*) from public.ansim_ping_rooms
--          where coalesce(keys->>'c','') = '')          as rooms_without_keys;

-- ============================================================
-- [확인 2] 실행 전 점검 — 토큰 없는 방 (revoke 전에 반드시 0 이어야 함)
-- ============================================================
-- select id from public.ansim_ping_rooms
--  where coalesce(keys->>'s','') = '' or coalesce(keys->>'c','') = '' or coalesce(keys->>'f','') = '';

-- ============================================================
-- [확인 3] 실행 후 — 익명 키로 테이블이 안 보여야 정상 (401 이면 성공)
-- ============================================================
-- curl -s -o /dev/null -w "%{http_code}\n" \
--   "https://dvguhjohruxjlynysams.supabase.co/rest/v1/ansim_ping_rooms?select=id,ops" \
--   -H "apikey: <anon 키>" -H "Authorization: Bearer <anon 키>"
-- → 401 (또는 200 + 빈 배열) 이면 정상, 200 + 방 목록이면 실패


-- ============================================================
-- (선택) 후속 정리 — 필요할 때만 하나씩 실행하세요
-- ============================================================

-- (A) ops 안에 남은 예전 tokens 흔적 지우기 — 토큰은 이제 keys 컬럼에만 있어야 합니다.
-- update public.ansim_ping_ops
--    set op = op #- '{v,tokens}'
--  where op->>'k' = 'config' and (op->'v') ? 'tokens';

-- (B) 90일 지난 슬롯·메모 op 정리 (현재 상태를 만드는 config/sched/med 는 남김)
-- delete from public.ansim_ping_ops
--  where created_at < now() - interval '90 days'
--    and op->>'k' in ('slot','prn','mood','chips','memo','task','handover','vital','medtake');

-- (C) 180일 넘게 쓰지 않은 방 지우기 (민감정보 보유기간)
-- delete from public.ansim_ping_rooms
--  where updated_at < now() - interval '180 days';

-- (D) 테스트 방 비우기 (예: pouchdemo77 만 남기고)
-- update public.ansim_ping_rooms set ops = '[]'::jsonb
--  where id <> 'pouchdemo77';
-- delete from public.ansim_ping_ops where room <> 'pouchdemo77';
