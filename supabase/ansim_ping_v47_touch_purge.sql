-- ============================================================
-- 안심핑 v4.7 — '읽기만 한 방'이 180일에 지워지지 않게 (D25 보완)
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 실행 순서: v4_rls → v41_patch → v41_purge_cleanup → v46_retention_metrics → **이 파일**
-- 작성: 2026-12-03 · 대상: app.js v4.7 (v=64)
-- ============================================================
--
-- ■ 왜 필요한가
--   180일 자동 파기(ansim_purge_stale)는 rooms.updated_at 만 봅니다.
--   updated_at 은 '저장(push)' 때만 바뀌므로, 어르신이 매일 화면만 열어 보고
--   아무것도 누르지 않는 방은 '마지막 사용 후 180일'이 아니라
--   '마지막 저장 후 180일'에 지워져 설정·열쇠까지 사라집니다.
--
-- ■ 이 파일이 하는 일
--   1) ansim_touch(p_room, p_token) — 방을 열 때 앱이 하루 한 번 호출해
--      updated_at 을 now() 로 올립니다(열쇠가 맞는 사람만).
--   2) ansim_purge_stale() 을 다시 정의 — 최근 180일 안에 저장된 기록(ops[].t)이
--      있는 방은 updated_at 이 오래됐어도 지우지 않습니다.
--
-- ■ 앱 쪽
--   app.js v4.7 은 RPC(ansim_room)가 성공한 환경에서만 ansim_touch 를 부릅니다.
--   이 SQL 을 실행하지 않으면 호출되지 않으므로(404) 화면에는 영향이 없습니다.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 방을 연 것도 '사용'으로 세기 — 하루 한 번만 갱신
-- ------------------------------------------------------------
create or replace function public.ansim_touch(p_room text, p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(public.ansim_role(p_room, p_token), '') = '' then
    return;
  end if;

  update public.ansim_ping_rooms
     set updated_at = now()
   where id = p_room
     and updated_at < now() - interval '1 day';
end;
$$;

revoke all on function public.ansim_touch(text, text) from public;
grant execute on function public.ansim_touch(text, text) to anon, authenticated;

-- ------------------------------------------------------------
-- [2] 180일 자동 파기 — 최근 180일 안 저장 기록이 있는 방은 남깁니다
-- ------------------------------------------------------------
create or replace function public.ansim_purge_stale()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer;
begin
  delete from public.ansim_ping_rooms r
   where r.updated_at < now() - interval '180 days'
     and not exists (
       select 1
         from jsonb_array_elements(coalesce(r.ops, '[]'::jsonb)) o
        where (o->>'t') ~ '^[0-9]{10,}$'
          and to_timestamp(((o->>'t')::double precision) / 1000.0) > now() - interval '180 days'
     );
  get diagnostics v_n = row_count;

  -- 익명 집계는 2년만 보관 (v46 과 같음)
  delete from public.ansim_ping_metrics m
   where m.day < ((now() at time zone 'Asia/Seoul')::date - 730);

  return v_n;
end;
$$;

revoke all on function public.ansim_purge_stale() from public, anon, authenticated;

commit;

-- ============================================================
-- [점검] 실행 후 확인
-- ============================================================
-- (1) 함수 확인
-- select proname from pg_proc where proname in ('ansim_touch','ansim_purge_stale');
--
-- (2) 지워질 방 미리 보기 (실제로 지우지 않음)
-- select id, updated_at from public.ansim_ping_rooms
--  where updated_at < now() - interval '180 days'
--    and not exists (
--      select 1 from jsonb_array_elements(coalesce(ops,'[]'::jsonb)) o
--       where (o->>'t') ~ '^[0-9]{10,}$'
--         and to_timestamp(((o->>'t')::double precision)/1000.0) > now() - interval '180 days');
--
-- (3) 앱에서 방을 연 뒤 (같은 방 updated_at 이 오늘로 바뀌었는지)
-- select id, updated_at from public.ansim_ping_rooms where id = '방번호';
