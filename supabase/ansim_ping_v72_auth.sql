-- =====================================================================
-- 안심핑 v7.2 서버 업데이트 — 보호자(방 소유자) 로그인 + Supabase RLS (2026-12-26)
--
--   v70_people.sql 까지 적용된 상태에서 실행하세요. 여러 번 실행해도 안전합니다
--   (create or replace / if not exists / drop policy if exists).
--   ★ 운영 DB 반영 전 반드시 아래 [백업] 을 먼저 떠 두세요. 이 파일은 스스로 백업을 만들지 않습니다.
--
-- ■ 무엇이 바뀌나 (모두 가산적 — 기존 표·기록·함수 본문은 건드리지 않습니다)
--   [1] ansim_room_members : 방 ↔ 로그인 계정(auth.users) 매핑. role = owner | guardian | viewer
--   [2] ansim_member_role(p_room) : 로그인한 사람의 방 역할('owner'|'guardian'|'viewer'|'')
--   [3] ansim_role_token(p_room, p_token) : 기존 토큰 판정(keys.s/c/f/v·keys.people)을 그대로 옮긴 내부 함수
--   [4] ansim_role(p_room, p_token) 확장 : ① 토큰이 맞으면 토큰 역할 ② 없거나 틀리면 로그인 멤버십
--       → 기존 RPC(ansim_pull/push/subscribe/invite_state/touch/delete_room/cron_status/history)는
--         본문을 바꾸지 않아도 소유자(로그인)를 family 로 인식합니다.
--       → anon(비로그인) 요청은 auth.uid() 가 NULL 이라 지금과 완전히 같습니다(기존 11개 방 무중단).
--   [5] ansim_claim_room(p_room, p_token) : 기존 방을 내 계정에 귀속(가족 열쇠 보유 증명 필요)
--   [6] ansim_create_room_owned(p_room, p_keys) : 로그인한 보호자의 새 방(방 생성 + 소유자 등록 한 트랜잭션)
--   [7] ansim_my_rooms() : 내가 소유·연결된 방 목록(폰 변경 복구의 진입점)
--   [8] ansim_leave_room(p_room) : 내 계정 연결 해제(방·기록·링크는 그대로)
--   [9] ansim_room(p_room, p_token) : 응답에 member('' | owner | guardian | viewer) 를 더함(기존 키 유지)
--  [10] RLS : 로그인한 owner·guardian 에게만 ansim_ping_rooms / ansim_ping_ops 직접 SELECT 개방.
--       쓰기 정책은 열지 않습니다(쓰기는 계속 RPC 로만 — 5만 건 한도·키 회전·마스킹·purge 규칙 유지).
--       anon 은 지금처럼 전부 차단. ★ force row level security 는 금지(security definer 함수가 소유자권으로
--       표를 읽어야 합니다 — 걸면 이 구조가 깨집니다).
--   ※ 사람별 초대 만료(exp)·명부 회수 UI 는 v7.3 이후(이번 범위 아님).
--   ※ ?ref= blog·qr 집계(새 사건 이름 4개)는 범위를 나누어 ansim_ping_v72_ref.sql 로 따로 실행합니다.
--
-- ■ [백업] 실행 전 1회 — 읽기 전용(어느 방도 건드리지 않음). 대시보드 관례인 ansim_backup 스냅샷과 함께.
--   create schema if not exists ansim_backup;
--   create table if not exists ansim_backup.v72_rooms as
--     select * from public.ansim_ping_rooms;
--   create table if not exists ansim_backup.v72_ops as
--     select * from public.ansim_ping_ops;
--   select (select count(*) from ansim_backup.v72_rooms) as rooms,
--          (select count(*) from ansim_backup.v72_ops)   as ops;
--
-- ■ 실행 직후 스모크 (SQL Editor — 아래 값은 예시이니 실제 방 열쇠로 바꿔 넣으세요)
--   ① 기존 방의 어르신/요양보호사/가족 열쇠로: select public.ansim_room('<방>', '<열쇠>');
--      → 적용 전과 같은 mode (senior/caregiver/family) · member ''
--   ② 열쇠 2글자를 바꿔 넣기: select public.ansim_room('<방>', '<틀린열쇠>'); → mode ''
--   ③ anon 공개키로 GET /rest/v1/ansim_ping_rooms?select=id&limit=1 → 401/403 (차단 유지)
--   ④ select count(*) from public.ansim_ping_ops; → 백업 건수와 같음(변화 0)
--   ⑤ select * from public.ansim_room_members; → 빈 표(아직 아무도 귀속 전)
--
-- ■ [되돌리기] v7.2 이전으로 (앱도 v7.1.6 으로 되돌릴 때 함께 실행)
--   begin;
--   drop function if exists public.ansim_leave_room(text);
--   drop function if exists public.ansim_my_rooms();
--   drop function if exists public.ansim_claim_room(text, text);
--   drop function if exists public.ansim_create_room_owned(text, jsonb);
--   drop function if exists public.ansim_role_token(text, text);
--   drop function if exists public.ansim_member_role(text);
--   drop policy if exists ansim_members_read on public.ansim_room_members;
--   drop policy if exists ansim_ops_member_read on public.ansim_ping_ops;
--   drop policy if exists ansim_rooms_member_read on public.ansim_ping_rooms;
--   revoke all on public.ansim_ping_rooms from authenticated;
--   revoke all on public.ansim_ping_ops   from authenticated;
--   drop table if exists public.ansim_room_members;
--   commit;
--   notify pgrst, 'reload schema';
--   -- 그리고 supabase/ansim_ping_v70_people.sql 재실행 → ansim_role · ansim_room 원복(토큰 전용)
--   ※ 기록 데이터(ansim_ping_rooms/ansim_ping_ops)는 손대지 않습니다(신규 표만 삭제).
-- =====================================================================

begin;

-- ------------------------------------------------------------
-- [1] 방 ↔ 계정 매핑
-- ------------------------------------------------------------
create table if not exists public.ansim_room_members (
  room_id    text not null references public.ansim_ping_rooms(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null default 'owner' check (role in ('owner','guardian','viewer')),
  status     text not null default 'active' check (status in ('active','revoked')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

comment on table public.ansim_room_members is
  '안심핑 v7.2 — 방 소유자·멤버 매핑(auth.users). owner=로그인한 보호자(방 주인), guardian=로그인 가족, viewer=로그인 보기 전용';

-- 한 방에 활성 소유자는 하나
create unique index if not exists ansim_room_members_one_owner
  on public.ansim_room_members (room_id) where role = 'owner' and status = 'active';
create index if not exists ansim_room_members_user
  on public.ansim_room_members (user_id, status);

alter table public.ansim_room_members enable row level security;
revoke all on public.ansim_room_members from public, anon, authenticated;
grant select on public.ansim_room_members to authenticated;   -- 정책으로 행 제한(아래 [9-2])

-- ------------------------------------------------------------
-- [2] 로그인 사용자의 멤버 역할 원형: 'owner' | 'guardian' | 'viewer' | ''
--     security definer → 표 소유자권으로 읽으므로 RLS 재귀가 없습니다(force RLS 금지).
-- ------------------------------------------------------------
create or replace function public.ansim_member_role(p_room text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select m.role
      from public.ansim_room_members m
     where m.room_id = p_room
       and m.user_id = auth.uid()
       and m.status = 'active'
     limit 1), '');
$$;

comment on function public.ansim_member_role(text) is
  '안심핑 v7.2 — 로그인한 사용자(auth.uid)의 방 역할 원형(owner/guardian/viewer/빈 문자열)';

revoke all on function public.ansim_member_role(text) from public, anon;
grant execute on function public.ansim_member_role(text) to authenticated;   -- RLS 정책 평가에 필요
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ansim_member_role(text) to service_role;
  end if;
end $$;

-- ------------------------------------------------------------
-- [3] 기존 토큰 판정 (v70 ansim_role 의 case 문을 그대로 옮김 — 내부용)
--     keys.f/c/s/v 와 명부(keys.people) 를 지금과 똑같이 봅니다.
-- ------------------------------------------------------------
create or replace function public.ansim_role_token(p_room text, p_token text)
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

revoke all on function public.ansim_role_token(text, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ansim_role_token(text, text) to service_role;
  end if;
end $$;

-- ------------------------------------------------------------
-- [4] ansim_role 확장 — "토큰이 먼저, 없거나 틀리면 로그인 멤버십"
--     ※ 시그니처·반환·권한 그대로. 기존 RPC 들은 본문 수정 없이 이 함수로 소유자를 인식합니다.
-- ------------------------------------------------------------
create or replace function public.ansim_role(p_room text, p_token text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    nullif(public.ansim_role_token(p_room, p_token), ''),
    case public.ansim_member_role(p_room)
      when 'owner'    then 'family'
      when 'guardian' then 'family'
      when 'viewer'   then 'view'
      else ''
    end,
    '');
$$;

revoke all on function public.ansim_role(text, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ansim_role(text, text) to service_role;
  end if;
end $$;

-- ------------------------------------------------------------
-- [5] 기존 방을 내 계정에 귀속(Claim) — 가족 열쇠 보유 증명 필요
--     반환: {ok:true} | {ok:false, reason:'bad_room'|'already_owned'}
-- ------------------------------------------------------------
create or replace function public.ansim_claim_room(p_room text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_role  text;
  v_owner uuid;
begin
  if v_uid is null then
    raise exception 'login required' using errcode = '42501';
  end if;
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$' then
    return jsonb_build_object('ok', false, 'reason', 'bad_room');
  end if;
  v_role := coalesce(public.ansim_role_token(p_room, p_token), '');
  if v_role <> 'family' then
    raise exception 'family link required' using errcode = '42501';
  end if;

  select m.user_id into v_owner
    from public.ansim_room_members m
   where m.room_id = p_room and m.role = 'owner' and m.status = 'active'
   limit 1;
  if v_owner is not null and v_owner <> v_uid then
    return jsonb_build_object('ok', false, 'reason', 'already_owned');
  end if;

  begin
    insert into public.ansim_room_members (room_id, user_id, role, status)
    values (p_room, v_uid, 'owner', 'active')
    on conflict (room_id, user_id) do update
      set role = 'owner', status = 'active', updated_at = now();
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'already_owned');   -- 동시 귀속 경합
  end;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.ansim_claim_room(text, text) from public, anon;
grant execute on function public.ansim_claim_room(text, text) to authenticated;

-- ------------------------------------------------------------
-- [6] 로그인한 보호자의 새 방: 방 생성 + 소유자 등록을 한 트랜잭션으로
--     (이미 있는 방은 덮어쓰지 않고 false)
-- ------------------------------------------------------------
create or replace function public.ansim_create_room_owned(p_room text, p_keys jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  ks    jsonb;
begin
  if v_uid is null then
    raise exception 'login required' using errcode = '42501';
  end if;
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$' then
    raise exception 'bad room id' using errcode = '22023';
  end if;
  if (select count(*) from public.ansim_ping_rooms r
       where r.created_at > now() - interval '1 minute') >= 30 then
    raise exception 'too many new rooms, try later' using errcode = '54000';
  end if;

  ks := jsonb_build_object(
          's', coalesce(p_keys->>'s', ''), 'c', coalesce(p_keys->>'c', ''),
          'f', coalesce(p_keys->>'f', ''), 'v', coalesce(p_keys->>'v', ''));
  if coalesce(ks->>'s', '') !~ '^[a-z0-9]{6,40}$'
     or coalesce(ks->>'c', '') !~ '^[a-z0-9]{6,40}$'
     or coalesce(ks->>'f', '') !~ '^[a-z0-9]{6,40}$'
     or (coalesce(ks->>'v', '') <> '' and ks->>'v' !~ '^[a-z0-9]{6,40}$') then
    raise exception 'weak keys' using errcode = '22023';
  end if;

  insert into public.ansim_ping_rooms (id, ops, keys, keys_at)
  values (p_room, '[]'::jsonb, ks, 0)
  on conflict (id) do nothing;
  if not found then
    return false;   -- 이미 있는 방(남의 방) — 덮어쓰지 않음
  end if;

  insert into public.ansim_room_members (room_id, user_id, role, status)
  values (p_room, v_uid, 'owner', 'active')
  on conflict (room_id, user_id) do nothing;
  return true;
end;
$$;

revoke all on function public.ansim_create_room_owned(text, jsonb) from public, anon;
grant execute on function public.ansim_create_room_owned(text, jsonb) to authenticated;

-- ------------------------------------------------------------
-- [7] 내 방 목록 — 로그인·폰 변경 복구의 진입점
--     방 번호·역할·어르신 성함(최신 config op) 만 돌려줍니다(열쇠 없음).
-- ------------------------------------------------------------
create or replace function public.ansim_my_rooms()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'room', m.room_id,
           'role', m.role,
           'name', coalesce((
              select left(coalesce(o.op #>> '{v,elder}', ''), 30)
                from public.ansim_ping_ops o
               where o.room = m.room_id and o.op ->> 'k' = 'config'
               order by o.seq desc limit 1), ''),
           'updated_at', r.updated_at
         ) order by r.updated_at desc), '[]'::jsonb)
    from public.ansim_room_members m
    join public.ansim_ping_rooms r on r.id = m.room_id
   where m.user_id = auth.uid() and m.status = 'active';
$$;

revoke all on function public.ansim_my_rooms() from public, anon;
grant execute on function public.ansim_my_rooms() to authenticated;

-- ------------------------------------------------------------
-- [8] 내 계정 연결 해제 — 멤버 행만 삭제(방·기록·가족 링크는 그대로)
-- ------------------------------------------------------------
create or replace function public.ansim_leave_room(p_room text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_n   integer := 0;
begin
  if v_uid is null then
    raise exception 'login required' using errcode = '42501';
  end if;
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$' then
    return jsonb_build_object('ok', false, 'reason', 'bad_room');
  end if;
  delete from public.ansim_room_members m
   where m.room_id = p_room and m.user_id = v_uid;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', true, 'removed', v_n);
end;
$$;

revoke all on function public.ansim_leave_room(text) from public, anon;
grant execute on function public.ansim_leave_room(text) to authenticated;

-- ------------------------------------------------------------
-- [9] ansim_room 응답에 '내 멤버 역할' 추가 (기존 키 유지 — 앱 하위호환)
--     반환: {exists, mode, people, member}
--     member = '' | 'owner' | 'guardian' | 'viewer' (anon 요청이면 항상 '')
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
  v_mem  text;
begin
  if p_room is null or p_room !~ '^[a-z0-9]{4,24}$' then
    return jsonb_build_object('exists', false, 'mode', '', 'people', true, 'member', '');
  end if;
  if not exists (select 1 from public.ansim_ping_rooms r where r.id = p_room) then
    return jsonb_build_object('exists', false, 'mode', '', 'people', true, 'member', '');
  end if;
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  v_mem  := coalesce(public.ansim_member_role(p_room), '');
  return jsonb_build_object('exists', true, 'mode', v_role, 'people', true, 'member', v_mem);
end;
$$;

revoke all on function public.ansim_room(text, text) from public;
grant execute on function public.ansim_room(text, text) to anon, authenticated;   -- v70 과 동일

-- ------------------------------------------------------------
-- [9-2] RLS 정책 — 로그인한 owner·guardian 에게만 SELECT 개방
--       (원본 config·keys 에 모든 역할 열쇠가 들어 있어 viewer 에게는 열지 않습니다.
--        viewer 화면은 RPC(ansim_pull) 마스킹으로 그대로 동작합니다)
--       ※ 쓰기 정책은 열지 않음. force row level security 금지.
-- ------------------------------------------------------------
grant select on public.ansim_ping_rooms to authenticated;
grant select on public.ansim_ping_ops   to authenticated;

drop policy if exists ansim_rooms_member_read on public.ansim_ping_rooms;
create policy ansim_rooms_member_read on public.ansim_ping_rooms
  for select to authenticated
  using (public.ansim_member_role(id) in ('owner', 'guardian'));

drop policy if exists ansim_ops_member_read on public.ansim_ping_ops;
create policy ansim_ops_member_read on public.ansim_ping_ops
  for select to authenticated
  using (public.ansim_member_role(room) in ('owner', 'guardian'));

-- 멤버 표: 본인 행 + 내가 소유·관리하는 방의 멤버 목록
drop policy if exists ansim_members_read on public.ansim_room_members;
create policy ansim_members_read on public.ansim_room_members
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.ansim_member_role(room_id) in ('owner', 'guardian')
  );

commit;

notify pgrst, 'reload schema';

-- =====================================================================
-- 확인용 (선택)
--   (1) 새 함수가 보이는지: select proname from pg_proc
--         where proname in ('ansim_member_role','ansim_role_token','ansim_claim_room',
--                           'ansim_create_room_owned','ansim_my_rooms','ansim_leave_room');
--   (2) 정책: select policyname, tablename from pg_policies
--         where tablename in ('ansim_ping_rooms','ansim_ping_ops','ansim_room_members');
--   (3) force RLS 가 꺼져 있는지(둘 다 false 여야 정상):
--       select relname, relrowsecurity, relforcerowsecurity from pg_class
--         where relname in ('ansim_ping_rooms','ansim_ping_ops','ansim_room_members');
-- =====================================================================
