-- =====================================================================
-- 안심핑 · 작심삼공일 — 1:1 문의 관리자 페이지(SQL)  v1.0 (2026-12-05)
--
--   ※ 이 파일은 '관리자 화면'만 담당합니다.
--      문의 접수·내 문의 보기는 작심삼공일이 먼저 올린
--      `jaksim301/supabase/support_1to1.sql` 의 public.support_ticket 표와
--      support_submit / support_my_list / support_ticket_get 함수를 그대로 씁니다.
--      (그 함수들을 다시 정의하지 않습니다 — 두 앱이 같은 함수를 함께 씁니다)
--
--   이 파일이 만드는 것
--     1) public.support_admin_cfg   : 관리자 비밀번호의 SHA-256 해시만 보관(k='admin_hash')
--     2) public.support_admin_list  : 비밀번호가 맞을 때만 문의 목록(최신 100건)을 돌려줌
--     3) public.support_admin_reply : 비밀번호가 맞을 때만 답변·상태를 저장
--
--   여러 번 실행해도 안전합니다(create ... if not exists / create or replace).
--   실행 전에 support_1to1.sql 이 먼저 실행되어 있어야 합니다(표가 없으면 아래 확인 쿼리가 알려 줍니다).
-- =====================================================================

create extension if not exists pgcrypto;   -- 비밀번호 해시(sha256) · 앱에서 만든 해시를 그대로 저장해도 됩니다

-- 1) 관리자 설정 표 ----------------------------------------------------
create table if not exists public.support_admin_cfg (
  k text primary key,
  v text
);

alter table public.support_admin_cfg enable row level security;

-- 표에는 아무도 직접 닿지 않습니다 (아래 두 함수로만)
revoke all on table public.support_admin_cfg from public;
revoke all on table public.support_admin_cfg from anon;
revoke all on table public.support_admin_cfg from authenticated;

drop policy if exists support_admin_cfg_read  on public.support_admin_cfg;
drop policy if exists support_admin_cfg_write on public.support_admin_cfg;

-- 2) 비밀번호 확인 (두 함수가 같은 규칙을 씁니다) -----------------------
--    · admin_hash 가 비어 있으면 '아무도 못 들어옴' 이 기본값입니다(안전한 실패).
--    · 틀리면 42501 (권한 없음) 예외 — PostgREST 는 403 으로 돌려줍니다.
create or replace function public.support__admin_ok(p_hash text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_saved text;
  v_in    text := lower(btrim(coalesce(p_hash, '')));
begin
  select v into v_saved from public.support_admin_cfg where k = 'admin_hash';
  if v_saved is null or length(v_saved) < 32 then return false; end if;
  return v_in <> '' and v_in = lower(btrim(v_saved));
end;
$$;
revoke all on function public.support__admin_ok(text) from public, anon, authenticated;

-- 3) 관리자 목록 -------------------------------------------------------
--    p_app    : all | ansim | jaksim
--    p_status : all | open | answered | closed
create or replace function public.support_admin_list(
  p_admin_hash text,
  p_app        text default 'all',
  p_status     text default 'all'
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
  if not public.support__admin_ok(p_admin_hash) then
    raise exception 'admin auth' using errcode = '42501';
  end if;
  if v_app not in ('all', 'ansim', 'jaksim') then
    raise exception 'invalid app' using errcode = '22023';
  end if;
  if v_st not in ('all', 'open', 'answered', 'closed') then
    raise exception 'invalid status' using errcode = '22023';
  end if;

  /* 사진은 목록에 함께 담되, 응답이 너무 커지지 않게 최신 것부터 합계 8MB까지만 담습니다.
     (그 밖의 문의는 photos 를 비우고 photosHidden=true 로 표시 — 글·기기 정보는 그대로 보입니다) */
  select coalesce(jsonb_agg(t order by (t->>'at')::bigint desc), '[]'::jsonb)
    into v_out
    from (
      select jsonb_build_object(
               'id',    c.id,
               'no',    c.no,
               'app',   c.app,
               'room',  c.room,
               'cat',   c.category,
               'title', c.title,
               'body',  c.body,
               'photos', case when c.acc <= 8000000 then c.photos else '[]'::jsonb end,
               'photosHidden', (c.acc > 8000000),
               'meta',  c.meta,
               'status', c.status,
               'answer', c.answer,
               'at',    floor(extract(epoch from c.created_at) * 1000)::bigint,
               'ansAt', case when c.answered_at is null then null
                             else floor(extract(epoch from c.answered_at) * 1000)::bigint end,
               'expAt', floor(extract(epoch from c.expires_at) * 1000)::bigint
             ) as t
        from (
          select b.*,
                 sum(b.plen) over (order by b.created_at desc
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

-- 4) 관리자 답변 -------------------------------------------------------
--    p_no     : 접수번호 (예: AN-3F9A2C71 / JS-3F9A2C71)
--    p_status : answered(기본) | closed | open
--    답변은 2000자까지 저장합니다. 접수번호가 없으면 false.
create or replace function public.support_admin_reply(
  p_admin_hash text,
  p_no         text,
  p_reply      text,
  p_status     text default 'answered'
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_st    text := coalesce(nullif(btrim(p_status), ''), 'answered');
  v_ans   text := btrim(coalesce(p_reply, ''));
  v_n     int  := 0;
begin
  if not public.support__admin_ok(p_admin_hash) then
    raise exception 'admin auth' using errcode = '42501';
  end if;
  if v_st not in ('open', 'answered', 'closed') then
    raise exception 'invalid status' using errcode = '22023';
  end if;
  if p_no is null or btrim(p_no) = '' then return false; end if;
  if length(v_ans) > 2000 then
    raise exception 'reply too long' using errcode = '22023';
  end if;

  update public.support_ticket
     set answer      = nullif(left(v_ans, 2000), ''),
         status      = v_st,
         answered_at = case when v_st = 'open' then null else now() end
   where no = btrim(p_no)
     and expires_at > now();

  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- 5) 실행 권한 — 두 앱의 익명 키로 호출합니다 (표 접근 권한은 주지 않음) ----
revoke all on function public.support_admin_list(text, text, text) from public;
revoke all on function public.support_admin_reply(text, text, text, text) from public;
grant execute on function public.support_admin_list(text, text, text) to anon, authenticated;
grant execute on function public.support_admin_reply(text, text, text, text) to anon, authenticated;

-- PostgREST 스키마 캐시 새로 고침 (함수가 바로 보이게)
notify pgrst, 'reload schema';

-- =====================================================================
-- 6) 관리자 비밀번호 (최초 1회 · 바꿀 때마다)
--
--    admin.html 의 [비밀번호 바꾸기]에 새 비밀번호를 넣으면 아래와 같은 SQL 을
--    만들어 줍니다. 그 SQL 을 여기에 붙여 실행하세요.
--
--    insert into public.support_admin_cfg (k, v)
--    values ('admin_hash', encode(digest('새-비밀번호', 'sha256'), 'hex'))
--    on conflict (k) do update set v = excluded.v;
--
--    · 비밀번호는 이 표에 해시(64자)로만 남습니다. 평문은 어디에도 저장하지 않습니다.
--    · admin.html 코드에는 비밀번호도 해시도 넣지 않습니다(브라우저에서 계산만).
-- =====================================================================

-- 확인용 — 표·함수가 준비됐는지 봅니다
select
  to_regclass('public.support_ticket')     as ticket_table,
  to_regclass('public.support_admin_cfg')  as admin_table,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('support_admin_list', 'support_admin_reply')) as admin_functions;
