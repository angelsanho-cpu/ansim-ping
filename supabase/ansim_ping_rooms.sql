-- ============================================================
-- 안심핑(가칭) — Supabase 저장소 준비 SQL
-- 프로젝트: gamsung-portal 과 같은 Supabase 프로젝트 재사용
--           (기존 portal_* 테이블은 건드리지 않고 새 테이블만 만듭니다)
-- 실행 위치: Supabase 대시보드 → SQL Editor → 아래 전체 붙여넣고 Run
-- ============================================================

create table if not exists public.ansim_ping_rooms (
  id         text primary key,
  ops        jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.ansim_ping_rooms is '안심핑 방 상태 (방 1개 = 행 1개, 이벤트 배열 ops)';

alter table public.ansim_ping_rooms enable row level security;

-- 링크를 아는 사람만 쓰는 프로토타입 정책 (로그인 없이 열리는 앱)
drop policy if exists ansim_ping_read   on public.ansim_ping_rooms;
drop policy if exists ansim_ping_insert on public.ansim_ping_rooms;
drop policy if exists ansim_ping_update on public.ansim_ping_rooms;

create policy ansim_ping_read   on public.ansim_ping_rooms for select using (true);
create policy ansim_ping_insert on public.ansim_ping_rooms for insert with check (true);
create policy ansim_ping_update on public.ansim_ping_rooms for update using (true) with check (true);

grant select, insert, update on public.ansim_ping_rooms to anon, authenticated;

-- 확인
-- select id, jsonb_array_length(ops) as events, updated_at from public.ansim_ping_rooms order by updated_at desc limit 5;
