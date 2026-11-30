-- ============================================================
-- 안심핑(가칭) — Supabase 저장소
-- 프로젝트: gamsung-portal 과 같은 Supabase 프로젝트 재사용
--           (기존 portal_* 테이블은 건드리지 않고 새 테이블만 만듭니다)
-- 실행 위치: Supabase 대시보드 → SQL Editor → 아래 전체 붙여넣고 Run
-- ※ 2026-11-30 기준 이 테이블은 이미 만들어져 있고, 아래 내용이
--    대시보드(Table Editor + Policies)로 적용되어 있습니다.
--    (RLS 켜짐 + 전체 허용 정책 ansim_public_all)
-- ============================================================

create table if not exists public.ansim_ping_rooms (
  id         text primary key,
  ops        jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.ansim_ping_rooms is '안심핑 방 상태 (방 1개 = 행 1개, 이벤트 배열 ops)';

alter table public.ansim_ping_rooms enable row level security;

-- 로그인 없는 링크 앱이라, 방 번호를 아는 사람이 읽고 쓸 수 있게 둔다.
drop policy if exists ansim_public_all on public.ansim_ping_rooms;
create policy ansim_public_all on public.ansim_ping_rooms
  for all to public using (true) with check (true);

-- PostgREST(anon 키)에 권한 부여 — 대시보드에서 만든 테이블은 자동으로 붙지 않는다.
grant select, insert, update on public.ansim_ping_rooms to anon, authenticated;

-- 확인
-- select id, jsonb_array_length(ops) as events, updated_at
--   from public.ansim_ping_rooms order by updated_at desc limit 5;
