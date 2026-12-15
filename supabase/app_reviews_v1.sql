-- =====================================================================
-- 안심핑 · 작심삼공일 · 파워J 여행 콘솔 — 한 줄 후기 (공용 표 + 공개 뷰 + 관리자 RPC)
--   v1 (2026-12-15) · 여러 번 실행해도 안전합니다.
--
--   무엇을 하나
--     1) public.app_reviews — 세 앱의 후기를 한 표에 모읍니다.
--        · 앱(anon)은 넣기(insert)만 됩니다. 승인(approved)·이벤트(is_event)는 반드시 false 로만 넣을 수 있습니다.
--        · 아쉬웠던 점(improvement_note)은 공개 뷰에 넣지 않습니다 — 관리자만 봅니다.
--     2) public.public_app_reviews — 첫 화면에 보여 줄 것만(승인 + 공개 동의 + 비밀 아닌 칸만) 담은 뷰.
--        · 앱은 이 뷰만 읽을 수 있습니다. 표 전체(미승인·비공개·아쉬운 점)는 읽을 수 없습니다.
--     3) 관리자 함수 — 기존 1:1 문의와 같은 2시간 입장권(support__admin_tok)으로 확인·승인합니다.
--        review_admin_list(p_token, p_app) · review_admin_update(p_token, p_id, p_approved, p_is_event)
--
--   ※ support_admin_v2.sql 이 먼저 적용돼 있어야 합니다(입장권 함수 support__admin_tok).
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- 1) 표 -----------------------------------------------------------------
create table if not exists public.app_reviews (
  id               uuid primary key default gen_random_uuid(),
  app_id           text not null check (app_id in ('ansim-ping', 'jaksim301', 'travel-console')),
  stars            int  not null check (stars between 1 and 5),
  content          text not null check (char_length(btrim(content)) between 2 and 160),
  role             text not null check (char_length(btrim(role)) between 1 and 40),
  display_month    text not null default to_char(now() at time zone 'Asia/Seoul', 'YYYY"년 "FMMM"월"'),
  consent_public   boolean not null default true,
  improvement_note text,
  is_event         boolean not null default false,
  approved         boolean not null default false,
  created_at       timestamptz not null default now()
);

-- 아쉬운 점은 400자까지만 (너무 긴 글·깨진 글 방지)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'app_reviews_note_len') then
    alter table public.app_reviews
      add constraint app_reviews_note_len check (improvement_note is null or char_length(improvement_note) <= 400);
  end if;
end $$;

create index if not exists app_reviews_public_idx
  on public.app_reviews (app_id, created_at desc) where approved = true and consent_public = true;
create index if not exists app_reviews_pending_idx
  on public.app_reviews (created_at desc) where approved = false;

-- 2) 권한 · RLS ---------------------------------------------------------
alter table public.app_reviews enable row level security;

-- 표에는 아무 권한도 주지 않습니다 (읽기·고치기·지우기 모두 막힘). 넣기만 따로 엽니다.
revoke all on table public.app_reviews from public, anon, authenticated;

drop policy if exists app_reviews_insert_only on public.app_reviews;
create policy app_reviews_insert_only on public.app_reviews
  for insert to anon, authenticated
  with check (approved = false and is_event = false);

grant insert on table public.app_reviews to anon, authenticated;

-- 3) 공개 뷰 -----------------------------------------------------------
--    승인(true) + 공개 동의(true)만, 보여 줄 칸만. 아쉬운 점(improvement_note)은 넣지 않습니다.
create or replace view public.public_app_reviews as
select id, app_id, stars, content, role, display_month, is_event, created_at
  from public.app_reviews
 where approved = true and consent_public = true
 order by created_at desc;

revoke all on public.public_app_reviews from public, anon, authenticated;
grant select on public.public_app_reviews to anon, authenticated;

-- 4) 관리자 — 목록 (입장권) --------------------------------------------
create or replace function public.review_admin_list(p_token text, p_app text default 'all')
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_app text := coalesce(nullif(btrim(p_app), ''), 'all');
  v_out jsonb;
begin
  if not public.support__admin_tok(p_token) then
    raise exception 'admin auth' using errcode = '42501';
  end if;
  if v_app not in ('all', 'ansim-ping', 'jaksim301', 'travel-console') then
    raise exception 'invalid app' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(t order by (t->>'at')::bigint desc), '[]'::jsonb)
    into v_out
    from (
      select jsonb_build_object(
               'id', r.id, 'app', r.app_id, 'stars', r.stars, 'content', r.content,
               'role', r.role, 'month', r.display_month, 'consent', r.consent_public,
               'note', r.improvement_note, 'isEvent', r.is_event, 'approved', r.approved,
               'at', floor(extract(epoch from r.created_at) * 1000)::bigint
             ) as t
        from (
          select * from public.app_reviews
           where (v_app = 'all' or app_id = v_app)
           order by created_at desc
           limit 300
        ) r
    ) s;
  return v_out;
end;
$$;

-- 5) 관리자 — 승인·숨김 · 이벤트 표시 (입장권) ---------------------------
--    null 을 넘기면 그 칸은 그대로 둡니다.
create or replace function public.review_admin_update(
  p_token    text,
  p_id       uuid,
  p_approved boolean,
  p_is_event boolean
) returns boolean
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_n int := 0;
begin
  if not public.support__admin_tok(p_token) then
    raise exception 'admin auth' using errcode = '42501';
  end if;
  if p_id is null then return false; end if;

  update public.app_reviews
     set approved = coalesce(p_approved, approved),
         is_event = coalesce(p_is_event, is_event)
   where id = p_id;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- 6) 함수 권한 ---------------------------------------------------------
revoke all on function public.review_admin_list(text, text)             from public;
revoke all on function public.review_admin_update(text, uuid, boolean, boolean) from public;
grant execute on function public.review_admin_list(text, text)             to anon, authenticated;
grant execute on function public.review_admin_update(text, uuid, boolean, boolean) to anon, authenticated;

notify pgrst, 'reload schema';

-- 확인용: 표·뷰·함수가 준비됐는지 (0건이면 정상)
select
  (select count(*) from public.app_reviews)                        as review_rows,
  (select count(*) from public.public_app_reviews)                 as public_rows,
  (select count(*) from pg_proc where proname = 'review_admin_list')   as fn_list,
  (select count(*) from pg_proc where proname = 'review_admin_update') as fn_update;
