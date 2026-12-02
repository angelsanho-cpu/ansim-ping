-- ============================================================
-- 안심핑 v4.8 — 폰 시계와 무관한 열쇠 교체 + 180일 파기 판정 바로잡기
-- 실행 위치: Supabase 대시보드 → SQL Editor → 전체 붙여넣고 Run
-- 실행 순서: v4_rls → v41_patch → v41_purge_cleanup → v46_retention_metrics
--            → v47_touch_purge → **이 파일** (마지막)
-- 작성: 2026-12-03 · 대상: app.js v4.8 (v=65)
-- ============================================================
--
-- ■ 고치는 문제 1 — 폰 시계가 미래인 기기 한 대가 링크 재발급을 영원히 막음 (D26)
--   ansim_push 는 열쇠를 바꿀 때 'keys_at <= 기록 시각(t)' 일 때만 바꿉니다.
--   t 는 폰 시계라서, 시계가 1년 앞선 폰이 열쇠를 한 번 보내면 keys_at 이 1년 뒤로 올라가고,
--   그 뒤 정상 폰의 재발급은 '저장 성공(1)'으로 응답하면서 열쇠는 바뀌지 않습니다.
--   → 예전 요양보호사 링크가 계속 열리고, 가족 링크 재발급은 새 링크가 거절됩니다.
--   (Postgres 16 재현 완료: 재발급 응답 1, 새 가족 열쇠 mode '' / 예전 열쇠 mode 'family')
--
--   고친 방법: 기록 시각을 '서버 시각'보다 늦게 인정하지 않습니다(least(t, 지금)).
--   이미 미래로 올라간 keys_at 은 지금 시각으로 내립니다.
--
-- ■ 고치는 문제 2 — v47 파기 함수가 옛 ops 배열만 봄
--   v4 SQL 이후 기록은 ansim_ping_ops 테이블에 쌓이고 rooms.ops 는 이관 시점의 사본입니다.
--   v47 의 '최근 180일 기록이 있으면 보호'는 rooms.ops 의 폰 시각(t)만 봐서
--   (a) 새 기록을 보지 못하고 (b) 시계가 미래인 옛 기록 하나로 방이 영원히 남을 수 있습니다.
--   → 서버가 받은 시각(ansim_ping_ops.created_at)으로 판정합니다.
--
-- ■ 고치는 문제 3 — 방 초기화가 동의 기록까지 지움
--   v41_purge_cleanup 은 config 를 뺀 모든 행을 지워, 언제 누가 동의했는지(consent)도 사라졌습니다.
--   → 초기화해도 동의 기록은 남깁니다. (동의 철회는 방 삭제·별도 요청으로 처리)
--
-- ■ ansim_push 는 v41_purge_cleanup(초기화 시 실제 삭제)을 그대로 포함합니다.
-- ============================================================

begin;

-- ------------------------------------------------------------
-- [1] 이미 미래로 올라간 keys_at 바로잡기
-- ------------------------------------------------------------
update public.ansim_ping_rooms
   set keys_at = (extract(epoch from clock_timestamp()) * 1000)::bigint
 where keys_at > (extract(epoch from clock_timestamp()) * 1000)::bigint;

-- ------------------------------------------------------------
-- [2] 쓰기 — v41_purge_cleanup 과 같고, 열쇠 교체 시각만 서버 시각으로 상한
-- ------------------------------------------------------------
create or replace function public.ansim_push(
  p_room  text,
  p_token text,
  p_ops   jsonb
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_n    integer := 0;
  v_c    integer;
  v_cnt  bigint;
  x      jsonb;
  v_op   jsonb;
  v_k    text;
  v_tk   jsonb;
  v_t    bigint;
  v_now  bigint;
  v_seq  bigint;
begin
  v_role := coalesce(public.ansim_role(p_room, p_token), '');
  if v_role = '' then
    raise exception 'unauthorized' using errcode = '42501';
  end if;
  if jsonb_typeof(p_ops) is distinct from 'array' then
    raise exception 'p_ops must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(p_ops) > 300 then
    raise exception 'too many ops' using errcode = '22023';
  end if;

  select count(*) into v_cnt from public.ansim_ping_ops o where o.room = p_room;
  if v_cnt >= 50000 then
    raise exception 'room is full' using errcode = '54000';
  end if;

  for x in select e.value from jsonb_array_elements(p_ops) as e(value) loop
    continue when jsonb_typeof(x) is distinct from 'object';
    continue when coalesce(x->>'id', '') = '' or length(x->>'id') > 80;
    continue when octet_length(x::text) > 300000;

    v_k  := coalesce(x->>'k', '');
    v_op := x;

    if v_role <> 'family' then
      continue when v_k = 'purge';
      if v_k = 'config' and jsonb_typeof(x->'v') = 'object' then
        v_op := (x #- '{v,tokens}') #- '{v,tokenOnly}';
      end if;
    end if;

    v_seq := null;
    insert into public.ansim_ping_ops (room, op_id, op)
    values (p_room, v_op->>'id', v_op)
    on conflict (room, op_id) do nothing
    returning seq into v_seq;
    get diagnostics v_c = row_count;
    v_n := v_n + v_c;

    -- 가족의 방 초기화(purge): 그 앞의 기록 행을 실제로 지움
    -- (설정·동의 기록·purge 행은 남김 — v4.8: 동의 기록은 증빙이라 초기화로 지우지 않음)
    if v_c = 1 and v_role = 'family' and v_k = 'purge' then
      delete from public.ansim_ping_ops o
       where o.room = p_room
         and o.seq < v_seq
         and coalesce(o.op->>'k', '') not in ('config', 'consent');
    end if;

    -- 가족의 열쇠 발급·재발급 → 서버 keys 교체
    if v_c = 1 and v_role = 'family' and v_k = 'config'
       and jsonb_typeof(x#>'{v,tokens}') = 'object' then
      v_tk  := x#>'{v,tokens}';
      v_now := (extract(epoch from clock_timestamp()) * 1000)::bigint;
      v_t   := case when coalesce(x->>'t', '') ~ '^[0-9]{1,15}$' then (x->>'t')::bigint else 0 end;
      v_t   := least(v_t, v_now);   -- v4.8: 폰 시계가 미래여도 서버 시각까지만 인정
      if coalesce(v_tk->>'s', '') ~ '^[a-z0-9]{6,40}$'
         and coalesce(v_tk->>'c', '') ~ '^[a-z0-9]{6,40}$'
         and coalesce(v_tk->>'f', '') ~ '^[a-z0-9]{6,40}$' then
        update public.ansim_ping_rooms r
           set keys    = jsonb_build_object('s', v_tk->>'s', 'c', v_tk->>'c', 'f', v_tk->>'f'),
               keys_at = v_t
         where r.id = p_room
           and r.keys_at <= v_t;
      end if;
    end if;
  end loop;

  update public.ansim_ping_rooms r
     set updated_at = now()
   where r.id = p_room;

  return v_n;
end;
$$;

revoke all on function public.ansim_push(text, text, jsonb) from public;
grant execute on function public.ansim_push(text, text, jsonb) to anon, authenticated;

-- ------------------------------------------------------------
-- [3] 180일 자동 파기 — 서버가 받은 시각으로 판정
--   지우는 방: 마지막 저장·열람(updated_at)이 180일 전 이고,
--             최근 180일 안에 서버가 받은 기록(ansim_ping_ops.created_at)도 없는 방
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
       select 1 from public.ansim_ping_ops o
        where o.room = r.id
          and o.created_at > now() - interval '180 days'
     );
  get diagnostics v_n = row_count;

  delete from public.ansim_ping_metrics m
   where m.day < ((now() at time zone 'Asia/Seoul')::date - 730);

  return v_n;
end;
$$;

revoke all on function public.ansim_purge_stale() from public, anon, authenticated;

-- ------------------------------------------------------------
-- [4] 익명 집계 사건 2개 추가 — 퍼널 입구 측정 (app.js v4.8)
--   demo_click : 첫 화면에서 [가입 없이 체험해 보기]를 누름
--   kit_scan   : 약국 인쇄물(print-kit.html) QR로 들어옴
-- ------------------------------------------------------------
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

commit;

-- ============================================================
-- [점검]
-- ============================================================
-- (1) 미래로 올라간 keys_at 이 남아 있지 않은지 — 0건이어야 정상
-- select id, keys_at from public.ansim_ping_rooms
--  where keys_at > (extract(epoch from now()) * 1000)::bigint;
--
-- (2) 지워질 방 미리 보기 (실제로 지우지 않음)
-- select r.id, r.updated_at from public.ansim_ping_rooms r
--  where r.updated_at < now() - interval '180 days'
--    and not exists (select 1 from public.ansim_ping_ops o
--                     where o.room = r.id and o.created_at > now() - interval '180 days');
