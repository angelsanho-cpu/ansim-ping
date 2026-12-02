-- ============================================================
-- 안심핑 v4.6 — 자동 파기(180일) + 익명 이용 집계
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 실행 순서: v4_rls → v41_patch → (선택) v41_purge_cleanup → 이 파일
-- 작성: 2026-12-03 · 대상: app.js v4.6 (v=62)
-- ============================================================
--
-- ■ 이 SQL이 하는 일
--   1) 익명 집계 테이블 ansim_ping_metrics(날짜·사건 이름·건수) + RPC ansim_track
--      - 방 번호·이름·기기 정보는 받지 않습니다. 처리방침 ① '익명 이용 집계'와 같습니다.
--      - SQL 실행 전에는 앱의 집계 요청이 404로 조용히 실패할 뿐, 화면에는 영향이 없습니다.
--   2) 마지막 사용(마지막 저장) 후 180일 지난 방을 지우는 함수 ansim_purge_stale()
--      + pg_cron 으로 매일 03:17(한국 시각)에 실행 — 처리방침 ③ '자동 파기'와 같습니다.
--
-- ■ 주의
--   - '마지막 사용'은 마지막으로 기록이 저장된 시각(updated_at)입니다.
--     보기만 하고 아무것도 저장하지 않은 방은 180일 뒤 지워집니다.
--   - pg_cron 이 꺼져 있으면 [3]은 안내만 남기고 넘어갑니다.
--     그때는 Dashboard → Database → Extensions 에서 pg_cron 을 켠 뒤 이 파일을 다시 실행하세요.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 익명 이용 집계
-- ------------------------------------------------------------
create table if not exists public.ansim_ping_metrics (
  day   date   not null,
  event text   not null,
  n     bigint not null default 0,
  primary key (day, event)
);

comment on table public.ansim_ping_metrics is
  '안심핑 익명 이용 집계 — (한국 날짜, 사건 이름)별 건수만. 방·사람을 알아볼 수 있는 값은 저장하지 않음';

alter table public.ansim_ping_metrics enable row level security;
revoke all on public.ansim_ping_metrics from anon, authenticated;

create or replace function public.ansim_track(p_event text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'Asia/Seoul')::date;
begin
  -- 앱이 보내는 사건 이름만 받습니다 (그 밖의 값은 조용히 무시)
  if p_event is null or p_event not in (
       'landing_view', 'room_created', 'demo_open',
       'open_family', 'open_caregiver', 'open_senior', 'check'
     ) then
    return;
  end if;

  insert into public.ansim_ping_metrics (day, event, n)
  values (v_day, p_event, 1)
  on conflict (day, event)
  do update set n = least(public.ansim_ping_metrics.n + 1, 10000000);
end;
$$;

revoke all on function public.ansim_track(text) from public;
grant execute on function public.ansim_track(text) to anon, authenticated;

-- ------------------------------------------------------------
-- [2] 180일 자동 파기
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
  -- ansim_ping_ops 는 rooms 를 참조(on delete cascade)하므로 방과 함께 지워집니다
  delete from public.ansim_ping_rooms r
   where r.updated_at < now() - interval '180 days';
  get diagnostics v_n = row_count;

  -- 익명 집계는 2년만 보관
  delete from public.ansim_ping_metrics m
   where m.day < ((now() at time zone 'Asia/Seoul')::date - 730);

  return v_n;
end;
$$;

-- 앱(익명 키)에서는 부를 수 없게 — 예약 작업과 SQL Editor 에서만 실행
revoke all on function public.ansim_purge_stale() from public, anon, authenticated;

commit;

-- ------------------------------------------------------------
-- [3] 매일 03:17(한국 시각 = UTC 18:17)에 자동 실행 (pg_cron)
-- ------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      create extension if not exists pg_cron with schema pg_catalog;
    exception when others then
      raise notice 'pg_cron 을 켤 수 없어 예약을 건너뜁니다 — Dashboard → Database → Extensions 에서 pg_cron 을 켠 뒤 이 파일을 다시 실행하세요. (%)', sqlerrm;
      return;
    end;
  end if;
  perform cron.schedule('ansim-purge-stale', '17 18 * * *', 'select public.ansim_purge_stale()');
  raise notice '예약 완료: ansim-purge-stale (매일 03:17 KST)';
end;
$$;

-- ============================================================
-- [점검] 실행 후 SQL Editor 에서 확인
-- ============================================================
-- (1) 예약 작업 확인
-- select jobname, schedule, command from cron.job where jobname = 'ansim-purge-stale';
--
-- (2) 지워질 방 미리 보기 (실제로 지우지 않음)
-- select id, updated_at from public.ansim_ping_rooms
--  where updated_at < now() - interval '180 days' order by updated_at;
--
-- (3) 최근 7일 이용 지표
-- select day, event, n from public.ansim_ping_metrics
--  where day > (now() at time zone 'Asia/Seoul')::date - 7
--  order by day desc, event;
--
-- (4) 전환 퍼널(일 단위): 첫 화면 → 방 만듦 → 요양보호사 링크 열림 → 체크
-- select day,
--        sum(n) filter (where event = 'landing_view')   as landing,
--        sum(n) filter (where event = 'demo_open')      as demo,
--        sum(n) filter (where event = 'room_created')   as rooms,
--        sum(n) filter (where event = 'open_caregiver') as caregiver_open,
--        sum(n) filter (where event = 'check')          as check_devices
--   from public.ansim_ping_metrics group by day order by day desc limit 14;
