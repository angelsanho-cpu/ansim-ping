-- ============================================================
-- 안심핑 v5.6 — 운영 안전장치 SQL (v55_push_fix 다음에 실행)
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 실행 순서: … v50_push → v55_push_fix → **이 파일**
-- 하는 일
--   ① 자주 쓰는 조회에 인덱스를 붙여 3화면 동기화(15초 폴링)를 가볍게
--   ② 오래된 푸시 구독·발송 기록 정리 함수 (개인정보 보유기간 180일 원칙)
--   ③ 방 하나가 차지하는 기록 수를 한눈에 보는 뷰 (요금제·용량 안내 근거)
--   ④ 방 생성 폭주를 막는 하루 한도 확인 함수 (Edge Function에서 호출)
-- 이 파일은 여러 번 실행해도 안전합니다(if not exists / or replace).
-- ============================================================

begin;

-- ① 인덱스 — 방별 최신순 조회(ansim_pull)와 날짜별 복약 판정이 가장 잦습니다
create index if not exists ansim_ping_ops_room_seq_idx
  on public.ansim_ping_ops (room, seq desc);
create index if not exists ansim_ping_ops_room_k_idx
  on public.ansim_ping_ops (room, (op ->> 'k'));
create index if not exists ansim_ping_ops_room_date_idx
  on public.ansim_ping_ops (room, (op ->> 'date'))
  where (op ->> 'k') = 'slot';
create index if not exists ansim_push_subs_room_role_idx
  on public.ansim_push_subs (room_id, role);

-- ② 보유기간 정리 — 180일 넘게 쓰이지 않은 방의 푸시 구독·발송 기록 삭제
create or replace function public.ansim_purge_push(p_days integer default 180)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_days integer := greatest(7, least(coalesce(p_days, 180), 3650));
  v_subs integer := 0;
  v_sent integer := 0;
begin
  delete from public.ansim_push_subs s
   where s.updated_at < now() - make_interval(days => v_days)
     and not exists (
       select 1 from public.ansim_ping_ops o
        where o.room = s.room_id
          and o.created_at > now() - make_interval(days => v_days)
     );
  get diagnostics v_subs = row_count;

  delete from public.ansim_push_sent
   where day < (current_date - v_days);
  get diagnostics v_sent = row_count;

  return jsonb_build_object('ok', true, 'subs', v_subs, 'sent', v_sent, 'days', v_days);
end;
$$;
revoke all on function public.ansim_purge_push(integer) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ansim_purge_push(integer) to service_role;
  end if;
end;
$$;

-- ③ 방별 기록 수 — 요금제 안내·용량 점검에 쓰는 읽기 전용 뷰
create or replace view public.ansim_room_usage as
select o.room,
       count(*)                              as ops,
       min(o.created_at)                     as first_at,
       max(o.created_at)                     as last_at,
       count(*) filter (where o.op ->> 'k' = 'slot')  as slot_ops,
       count(*) filter (where o.op ->> 'k' = 'config') as config_ops
  from public.ansim_ping_ops o
 group by o.room;
revoke all on public.ansim_room_usage from anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select on public.ansim_room_usage to service_role;
  end if;
end;
$$;

-- ④ 방 생성 폭주 방지 — 같은 IP·기기가 하루에 만들 수 있는 방 수 확인
--    (앱은 브라우저라 IP를 모르므로, 방을 만들 때 남기는 '첫 config'의 기기 표시를 씁니다.
--     Edge Function에서 호출하면 하루 한도를 넘긴 요청을 거절할 수 있습니다.)
create or replace function public.ansim_room_budget(p_ua text, p_limit integer default 20)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with mine as (
    select count(distinct o.room) as n
      from public.ansim_ping_ops o
     where o.op ->> 'k' = 'config'
       and left(coalesce(o.op #>> '{v,ua}', ''), 300) = left(coalesce(p_ua, ''), 300)
       and o.created_at > now() - interval '1 day'
  )
  select jsonb_build_object('used', n, 'limit', greatest(1, least(coalesce(p_limit, 20), 500)),
                            'ok', n < greatest(1, least(coalesce(p_limit, 20), 500)))
    from mine;
$$;
revoke all on function public.ansim_room_budget(text, integer) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.ansim_room_budget(text, integer) to service_role;
  end if;
end;
$$;

commit;

-- ============================================================
-- [점검]
-- ============================================================
-- (1) 인덱스가 붙었는지
-- select indexname from pg_indexes where tablename = 'ansim_ping_ops' order by 1;
-- (2) 방별 사용량 (service_role 또는 SQL Editor)
-- select * from public.ansim_room_usage order by ops desc limit 20;
-- (3) 정리 함수 미리보기 — 실제로 지웁니다
-- select public.ansim_purge_push(180);
