-- =====================================================================
-- 안심핑 · 작심삼공일 — 1:1 문의 관리자 보안 강화  v2 (2026-12-05)
--
--   support_admin.sql(v1) 다음에 한 번 실행하세요. 여러 번 실행해도 안전합니다.
--
--   바뀌는 점
--     1) 비밀번호는 bcrypt(소금 포함)로만 보관합니다. 옛 SHA-256 값은 첫 로그인 때 자동으로 바꾸고 지웁니다.
--        → 지금 쓰는 비밀번호 그대로 들어가면 됩니다.
--     2) 로그인하면 2시간짜리 '입장권'을 받고, 목록·답변은 입장권으로만 엽니다.
--        (옛 방식처럼 해시값만으로는 열 수 없습니다 — 해시가 유출돼도 못 씀)
--     3) 15분 동안 10번 틀리면 잠깁니다(전체 기준, 마지막 실패 15분 뒤 풀림).
--     4) [종료]·[다시 열기]처럼 상태만 바꿀 때는 답변 글을 건드리지 않습니다(p_reply = null).
--     5) 로그인 뒤 화면에서 비밀번호를 바꿀 수 있습니다(SQL 복사 불필요).
--     6) v1 의 해시 방식 함수(support_admin_list(text,text,text) 등)는 더 이상 열리지 않게 막습니다.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- 0) 입장권 · 실패 기록 표 ---------------------------------------------
create table if not exists public.support_admin_session (
  token_hash text primary key,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create table if not exists public.support_admin_fail (
  id bigserial primary key,
  at timestamptz not null default now()
);
alter table public.support_admin_session enable row level security;
alter table public.support_admin_fail    enable row level security;
revoke all on table public.support_admin_session from public, anon, authenticated;
revoke all on table public.support_admin_fail    from public, anon, authenticated;
revoke all on sequence public.support_admin_fail_id_seq from public, anon, authenticated;

-- 1) 로그인: 비밀번호 → 입장권 -----------------------------------------
create or replace function public.support_admin_login(p_pw text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_pw    text := coalesce(p_pw, '');
  v_bc    text;
  v_old   text;
  v_ok    boolean := false;
  v_fails int;
  v_tok   text;
begin
  -- 잠금 확인 (최근 15분 실패 10번 이상)
  delete from public.support_admin_fail where at < now() - interval '1 day';
  select count(*) into v_fails from public.support_admin_fail where at > now() - interval '15 minutes';
  if v_fails >= 10 then
    return jsonb_build_object('err', 'locked');
  end if;

  if length(v_pw) between 8 and 200 then
    select v into v_bc  from public.support_admin_cfg where k = 'admin_bcrypt';
    select v into v_old from public.support_admin_cfg where k = 'admin_hash';
    if v_bc is not null and length(v_bc) > 20 then
      v_ok := (crypt(v_pw, v_bc) = v_bc);
    elsif v_old is not null and length(v_old) >= 32 then
      -- 옛 SHA-256 값 → 맞으면 bcrypt 로 바꾸고 옛 값은 지웁니다
      if lower(btrim(v_old)) = encode(digest(v_pw, 'sha256'), 'hex') then
        v_ok := true;
        insert into public.support_admin_cfg (k, v) values ('admin_bcrypt', crypt(v_pw, gen_salt('bf', 10)))
          on conflict (k) do update set v = excluded.v;
        delete from public.support_admin_cfg where k = 'admin_hash';
      end if;
    end if;
  end if;

  if not v_ok then
    -- 예외를 던지면 실패 기록까지 되돌려지므로, 기록을 남기고 값으로 알려 줍니다
    insert into public.support_admin_fail default values;
    perform pg_sleep(0.4);
    return jsonb_build_object('err', 'auth', 'left', greatest(0, 9 - v_fails));
  end if;

  delete from public.support_admin_session where expires_at < now();
  v_tok := encode(gen_random_bytes(32), 'hex');
  insert into public.support_admin_session (token_hash, expires_at)
    values (encode(digest(v_tok, 'sha256'), 'hex'), now() + interval '2 hours');
  return jsonb_build_object('token', v_tok, 'exp', floor(extract(epoch from now() + interval '2 hours') * 1000)::bigint);
end;
$$;

-- 2) 입장권 확인 (안쪽 전용) --------------------------------------------
create or replace function public.support__admin_tok(p_token text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if p_token is null or length(p_token) <> 64 then return false; end if;
  return exists (select 1 from public.support_admin_session
                  where token_hash = encode(digest(p_token, 'sha256'), 'hex')
                    and expires_at > now());
end;
$$;
revoke all on function public.support__admin_tok(text) from public, anon, authenticated;

-- 3) 로그아웃 -----------------------------------------------------------
create or replace function public.support_admin_logout(p_token text)
returns boolean
language sql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
  delete from public.support_admin_session
   where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  select true;
$$;

-- 4) 목록 (입장권) ------------------------------------------------------
--    v1 과 같은 모양으로 돌려주되, 사진은 목록에 4MB 까지만 담습니다.
create or replace function public.support_admin_list2(
  p_token  text,
  p_app    text default 'all',
  p_status text default 'all'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_app text := coalesce(nullif(btrim(p_app), ''), 'all');
  v_st  text := coalesce(nullif(btrim(p_status), ''), 'all');
  v_out jsonb;
begin
  if not public.support__admin_tok(p_token) then
    raise exception 'admin auth' using errcode = '42501';
  end if;
  if v_app not in ('all', 'ansim', 'jaksim') then
    raise exception 'invalid app' using errcode = '22023';
  end if;
  if v_st not in ('all', 'open', 'answered', 'closed') then
    raise exception 'invalid status' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(t order by (t->>'at')::bigint desc), '[]'::jsonb)
    into v_out
    from (
      select jsonb_build_object(
               'id', c.id, 'no', c.no, 'app', c.app, 'room', c.room,
               'cat', c.category, 'title', c.title, 'body', c.body,
               'photos', case when c.acc <= 4000000 then c.photos else '[]'::jsonb end,
               'photosHidden', (c.acc > 4000000),
               'meta', c.meta, 'status', c.status, 'answer', c.answer,
               'at',    floor(extract(epoch from c.created_at) * 1000)::bigint,
               'ansAt', case when c.answered_at is null then null
                             else floor(extract(epoch from c.answered_at) * 1000)::bigint end,
               'expAt', floor(extract(epoch from c.expires_at) * 1000)::bigint
             ) as t
        from (
          select b.*, sum(b.plen) over (order by b.created_at desc
                                        rows between unbounded preceding and current row) as acc
            from (
              select id, no, app, room, category, title, body, photos, meta,
                     status, answer, answered_at, created_at, expires_at,
                     length(photos::text) as plen
                from public.support_ticket
               where (v_app = 'all' or app = v_app)
                 and (v_st = 'all' or status = v_st)
                 and expires_at > now()
               order by created_at desc
               limit 100
            ) b
        ) c
    ) s;
  return v_out;
end;
$$;

-- 5) 답변·상태 (입장권) -------------------------------------------------
--    p_reply 가 null 이면 답변 글은 그대로 두고 상태만 바꿉니다.
create or replace function public.support_admin_reply2(
  p_token  text,
  p_no     text,
  p_reply  text,
  p_status text default 'answered'
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_st  text := coalesce(nullif(btrim(p_status), ''), 'answered');
  v_ans text := btrim(coalesce(p_reply, ''));
  v_n   int  := 0;
begin
  if not public.support__admin_tok(p_token) then
    raise exception 'admin auth' using errcode = '42501';
  end if;
  if v_st not in ('open', 'answered', 'closed') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  if p_no is null or btrim(p_no) = '' then return false; end if;
  if length(v_ans) > 2000 then
    raise exception 'reply too long' using errcode = '22023';
  end if;
  if p_reply is not null and v_st = 'answered' and v_ans = '' then
    raise exception 'empty reply' using errcode = '22023';
  end if;

  update public.support_ticket
     set answer      = case when p_reply is null then answer else nullif(v_ans, '') end,
         status      = v_st,
         answered_at = case
                         when v_st = 'open' then null
                         when p_reply is not null then now()
                         else coalesce(answered_at, now())
                       end
   where no = btrim(p_no)
     and expires_at > now();
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- 6) 비밀번호 바꾸기 (로그인한 뒤) ---------------------------------------
create or replace function public.support_admin_change_pw(p_token text, p_old text, p_new text)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_bc text;
begin
  if not public.support__admin_tok(p_token) then
    raise exception 'admin auth' using errcode = '42501';
  end if;
  if p_new is null or length(p_new) < 10 or length(p_new) > 200 then
    raise exception 'weak password' using errcode = '22023';
  end if;
  select v into v_bc from public.support_admin_cfg where k = 'admin_bcrypt';
  if v_bc is null or crypt(coalesce(p_old, ''), v_bc) <> v_bc then
    insert into public.support_admin_fail default values;
    return false;   -- 지금 비밀번호가 틀림 (예외 대신 false — 실패 기록이 남도록)
  end if;
  update public.support_admin_cfg set v = crypt(p_new, gen_salt('bf', 10)) where k = 'admin_bcrypt';
  -- 다른 기기의 입장권은 모두 끊습니다 (지금 기기는 다시 로그인)
  -- where true: WHERE 없는 DELETE는 pg_safeupdate가 400으로 막습니다
  delete from public.support_admin_session where true;
  return true;
end;
$$;

-- 7) 권한 ---------------------------------------------------------------
revoke all on function public.support_admin_login(text)                      from public;
revoke all on function public.support_admin_logout(text)                     from public;
revoke all on function public.support_admin_list2(text, text, text)          from public;
revoke all on function public.support_admin_reply2(text, text, text, text)   from public;
revoke all on function public.support_admin_change_pw(text, text, text)      from public;
grant execute on function public.support_admin_login(text)                    to anon, authenticated;
grant execute on function public.support_admin_logout(text)                   to anon, authenticated;
grant execute on function public.support_admin_list2(text, text, text)        to anon, authenticated;
grant execute on function public.support_admin_reply2(text, text, text, text) to anon, authenticated;
grant execute on function public.support_admin_change_pw(text, text, text)    to anon, authenticated;

-- v1 해시 방식 입구는 닫습니다 (해시만 알아도 열리던 문제)
do $$
begin
  if to_regprocedure('public.support_admin_list(text,text,text)') is not null then
    execute 'revoke execute on function public.support_admin_list(text,text,text) from anon, authenticated';
  end if;
  if to_regprocedure('public.support_admin_reply(text,text,text,text)') is not null then
    execute 'revoke execute on function public.support_admin_reply(text,text,text,text) from anon, authenticated';
  end if;
end $$;

notify pgrst, 'reload schema';

-- 확인용
select
  (select count(*) from public.support_admin_cfg where k = 'admin_bcrypt') as bcrypt_set,
  (select count(*) from public.support_admin_cfg where k = 'admin_hash')   as legacy_left;

-- =====================================================================
-- 비밀번호를 처음부터 새로 정하고 싶을 때 (SQL 편집기에서 직접, 한 번만):
--   insert into public.support_admin_cfg (k, v)
--   values ('admin_bcrypt', extensions.crypt('새-비밀번호-10자-이상', extensions.gen_salt('bf', 10)))
--   on conflict (k) do update set v = excluded.v;
--   delete from public.support_admin_cfg where k = 'admin_hash';
-- =====================================================================
