-- =====================================================================
-- 안심핑 v6.7 서버 업데이트 (2026-12-06) — 공유 유입 집계 (관리자만 봄)
--   support_admin_v2.sql · v48 다음에 실행하세요. 여러 번 실행해도 안전합니다.
--   [1] ansim_track: 공유 장치 사건 이름 4개를 더 받습니다
--       share_v_open  보기 전용 화면 꼬리말 → 첫 화면 열림
--       share_v_room  그렇게 들어온 기기에서 새 방을 만듦 (7일 안)
--       share_c_open  요양보호사 설정 '다른 어르신 댁에도' → 첫 화면 열림
--       share_c_room  그렇게 들어온 기기에서 새 방을 만듦 (7일 안)
--       방 번호·이름·기기 정보는 저장하지 않습니다 (날짜·사건 이름·건수만).
--   [2] support_admin_metrics: 관리자 입장권으로만 집계를 읽습니다.
--       앱 사용자(anon)는 표를 직접 읽을 수 없습니다 (v46 에서 revoke 그대로).
-- =====================================================================

create or replace function public.ansim_track(p_event text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'Asia/Seoul')::date;
begin
  if p_event is null or p_event not in (
       'landing_view', 'room_created', 'demo_open', 'demo_click', 'kit_scan',
       'open_family', 'open_caregiver', 'open_senior', 'check',
       'share_v_open', 'share_v_room', 'share_c_open', 'share_c_room'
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

-- 관리자 전용 집계 읽기 — 최근 p_days 일(1~90), 사건 이름별 합계와 날짜별 줄
create or replace function public.support_admin_metrics(p_token text, p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_days int := least(greatest(coalesce(p_days, 30), 1), 90);
  v_from date := (now() at time zone 'Asia/Seoul')::date - (v_days - 1);
begin
  if not public.support__admin_tok(p_token) then
    raise exception 'admin auth' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'days', v_days,
    'total', coalesce((select jsonb_object_agg(event, s) from (
               select event, sum(n)::bigint as s from public.ansim_ping_metrics
                where day >= v_from group by event) t), '{}'::jsonb),
    'daily', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'event', event, 'n', n) order by day desc, event)
                 from public.ansim_ping_metrics
                where day >= v_from and event like 'share\_%'), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.support_admin_metrics(text, integer) from public;
grant execute on function public.support_admin_metrics(text, integer) to anon, authenticated;
