-- 안심핑 v7.0 사람별 명부 SQL 로컬 검증 (34개). 사용: v65까지 쌓은 DB에 supabase/ansim_ping_v70_people.sql 적용 후
--   psql -d <db> -f tests/sql/v70_people_test.sql  → PASS/FAIL 이 NOTICE 로 나옵니다. 시험 방(ppl70)은 끝에 지웁니다.
\set ON_ERROR_STOP on
set client_min_messages = notice;
create or replace function pg_temp.ok(name text, cond boolean) returns void language plpgsql as $$
begin if cond then raise notice 'PASS %', name; else raise notice 'FAIL %', name; end if; end $$;
create or replace function pg_temp.cfg_has_people(room text, tok text) returns boolean language sql as $$
  select coalesce(bool_or(e.value #> '{v,people}' is not null), false)
    from jsonb_array_elements(public.ansim_pull(room, tok, 0, 1000)->'ops') e $$;
create or replace function pg_temp.err(sqlt text) returns text language plpgsql as $$
begin execute sqlt; return 'ok'; exception when others then return sqlerrm; end $$;

delete from ansim_ping_ops where room='ppl70'; delete from ansim_ping_rooms where id='ppl70';
select public.ansim_create_room('ppl70', '{"s":"sss000aaa1","c":"ccc000aaa1","f":"fff000aaa1","v":"vvv000aaa1"}');
-- 가족이 명부 3명 등록 (A 가족, B 요양보호사, C 보기)
select public.ansim_push('ppl70','fff000aaa1','[{"id":"p1","t":1000,"k":"config","v":{"people":[{"id":"a","n":"지영","r":"family","t":"aaa111bbb1"},{"id":"b","n":"이미숙","r":"care","t":"bbb111ccc1"},{"id":"c","n":"막내","r":"view","t":"ccc111ddd1"}]}}]');
select pg_temp.ok('01 명부 가족 역할', public.ansim_role('ppl70','aaa111bbb1')='family');
select pg_temp.ok('02 명부 요양보호사 역할', public.ansim_role('ppl70','bbb111ccc1')='caregiver');
select pg_temp.ok('03 명부 보기 역할', public.ansim_role('ppl70','ccc111ddd1')='view');
select pg_temp.ok('04 모르는 열쇠는 거절', public.ansim_role('ppl70','zzz999zzz9')='');
select pg_temp.ok('05 ansim_room people:true·mode', (public.ansim_room('ppl70','bbb111ccc1')->>'people')='true' and public.ansim_room('ppl70','bbb111ccc1')->>'mode'='caregiver');
-- ★ 구멍: 가족이 아닌 역할에게 명부(가족 열쇠 포함)가 보이면 안 됨
select pg_temp.ok('06 요양보호사(c) pull에 명부 없음', not pg_temp.cfg_has_people('ppl70','ccc000aaa1'));
select pg_temp.ok('07 명부 요양보호사(B) pull에 명부 없음', not pg_temp.cfg_has_people('ppl70','bbb111ccc1'));
select pg_temp.ok('08 어르신(s) pull에 명부 없음', not pg_temp.cfg_has_people('ppl70','sss000aaa1'));
select pg_temp.ok('09 보기(v) pull에 명부 없음', not pg_temp.cfg_has_people('ppl70','vvv000aaa1'));
select pg_temp.ok('10 명부 보기(C) pull에 명부 없음', not pg_temp.cfg_has_people('ppl70','ccc111ddd1'));
select pg_temp.ok('11 가족 pull엔 명부 있음', pg_temp.cfg_has_people('ppl70','fff000aaa1'));
select pg_temp.ok('12 명부 가족(A) pull엔 명부 있음', pg_temp.cfg_has_people('ppl70','aaa111bbb1'));
-- 요양보호사가 명부를 몰래 바꾸려 함 → 저장 안 됨
select public.ansim_push('ppl70','ccc000aaa1','[{"id":"evil1","t":2000,"k":"config","v":{"people":[{"r":"family","t":"evil00evil"}],"cgName":"홍"}}]');
select pg_temp.ok('13 요양보호사 명부 변조 거절(역할)', public.ansim_role('ppl70','evil00evil')='');
select pg_temp.ok('14 요양보호사 config 저장본에 people 없음', (select op#>'{v,people}' is null and op#>>'{v,cgName}'='홍' from ansim_ping_ops where room='ppl70' and op_id='evil1'));
select public.ansim_push('ppl70','bbb111ccc1','[{"id":"evil2","t":2001,"k":"config","v":{"people":[{"r":"family","t":"evil11evil"}],"tokens":{"s":"sss999aaa1","c":"ccc999aaa1","f":"evil11evil"}}}]');
select pg_temp.ok('15 명부 요양보호사(B)도 명부·열쇠 변조 불가', public.ansim_role('ppl70','evil11evil')='' and public.ansim_role('ppl70','fff000aaa1')='family');
-- 보기는 쓰기 불가
select pg_temp.ok('16 명부 보기(C) 쓰기 거절', pg_temp.err($q$select public.ansim_push('ppl70','ccc111ddd1','[{"id":"v1","t":1,"k":"slot","v":{}}]')$q$) like '%read-only%');
-- 명부 가족(A)은 쓰기 가능
select pg_temp.ok('17 명부 가족(A) 쓰기', public.ansim_push('ppl70','aaa111bbb1','[{"id":"a1","t":2100,"k":"slot","v":{"s":"am"}}]')=1);
-- [끊기] B 제거
select public.ansim_push('ppl70','fff000aaa1','[{"id":"p2","t":3000,"k":"config","v":{"people":[{"r":"family","t":"aaa111bbb1","n":"지영"},{"r":"view","t":"ccc111ddd1","n":"막내"}]}}]');
select pg_temp.ok('18 끊은 B 역할 없음', public.ansim_role('ppl70','bbb111ccc1')='');
select pg_temp.ok('19 끊은 B pull 거절', pg_temp.err($q$select public.ansim_pull('ppl70','bbb111ccc1',0,10)$q$) like '%unauthorized%');
select pg_temp.ok('20 끊은 B 쓰기 거절', pg_temp.err($q$select public.ansim_push('ppl70','bbb111ccc1','[{"id":"x","t":1,"k":"slot","v":{}}]')$q$) like '%unauthorized%');
select pg_temp.ok('21 남은 A·C 그대로', public.ansim_role('ppl70','aaa111bbb1')='family' and public.ansim_role('ppl70','ccc111ddd1')='view');
-- 시계가 뒤인 오래된 명부가 새 명부를 덮지 못함 (B를 되살리려는 오래된 기록)
select public.ansim_push('ppl70','fff000aaa1','[{"id":"p-old","t":2500,"k":"config","v":{"people":[{"r":"care","t":"bbb111ccc1"}]}}]');
select pg_temp.ok('22 오래된 명부로 되살아나지 않음', public.ansim_role('ppl70','bbb111ccc1')='');
-- 미래 시각을 보내도 서버 시각까지만
-- 예전 앱식 열쇠 재발급(명부 필드 없음) → 명부 유지
select public.ansim_push('ppl70','fff000aaa1','[{"id":"tk1","t":4000,"k":"config","v":{"tokens":{"s":"sss000aaa1","c":"ccc000aaa2","f":"fff000aaa1","v":"vvv000aaa1"}}}]');
select pg_temp.ok('23 예전 앱 재발급 후 명부 유지', public.ansim_role('ppl70','aaa111bbb1')='family' and public.ansim_role('ppl70','ccc111ddd1')='view');
select pg_temp.ok('24 재발급 자체는 반영(c 교체)', public.ansim_role('ppl70','ccc000aaa2')='caregiver' and public.ansim_role('ppl70','ccc000aaa1')='');
-- 형식이 틀린 명부는 통째로 무시
select public.ansim_push('ppl70','fff000aaa1','[{"id":"bad1","t":5000,"k":"config","v":{"people":[{"r":"family","t":"SHORT"}]}}]');
select public.ansim_push('ppl70','fff000aaa1','[{"id":"bad2","t":5001,"k":"config","v":{"people":[{"r":"admin","t":"aaa222bbb2"}]}}]');
select public.ansim_push('ppl70','fff000aaa1','[{"id":"bad3","t":5002,"k":"config","v":{"people":[{"r":"view","t":"aaa333bbb3"},{"r":"family","t":"aaa333bbb3"}]}}]');
select public.ansim_push('ppl70','fff000aaa1',(select jsonb_build_array(jsonb_build_object('id','bad4','t',5003,'k','config','v',jsonb_build_object('people',jsonb_agg(jsonb_build_object('r','view','t','nine00000'||g))))) from generate_series(1,9) g));
select pg_temp.ok('25 틀린 명부 4종 무시(기존 유지)', public.ansim_role('ppl70','aaa111bbb1')='family' and public.ansim_role('ppl70','aaa222bbb2')='' and public.ansim_role('ppl70','aaa333bbb3')='' and public.ansim_role('ppl70','nine000001')='');
-- 8명은 허용
select public.ansim_push('ppl70','fff000aaa1',(select jsonb_build_array(jsonb_build_object('id','ok8','t',6000,'k','config','v',jsonb_build_object('people',jsonb_agg(jsonb_build_object('r','view','t','eight0000'||g))))) from generate_series(1,8) g));
select pg_temp.ok('26 8명까지 허용', public.ansim_role('ppl70','eight00008')='view' and public.ansim_role('ppl70','aaa111bbb1')='');
-- 빈 명부 = 모두 끊기
select public.ansim_push('ppl70','fff000aaa1','[{"id":"empty","t":7000,"k":"config","v":{"people":[]}}]');
select pg_temp.ok('27 빈 명부면 모두 끊김', public.ansim_role('ppl70','eight00001')='');
-- 기존 역할 열쇠는 명부와 무관하게 그대로
select pg_temp.ok('28 기존 s·f·v 열쇠 그대로', public.ansim_role('ppl70','sss000aaa1')='senior' and public.ansim_role('ppl70','fff000aaa1')='family' and public.ansim_role('ppl70','vvv000aaa1')='view');
-- 가리기 회귀: 요양보호사는 f 가려짐, 보기는 s·c·f 가려짐
select pg_temp.ok('29 가리기 회귀(요양보호사 f=~)', (select bool_and(coalesce(e.value#>>'{v,tokens,f}','~') in ('~','')) from jsonb_array_elements(public.ansim_pull('ppl70','ccc000aaa2',0,1000)->'ops') e where e.value->>'k'='config' and e.value#>'{v,tokens}' is not null));
select pg_temp.ok('30 가리기 회귀(보기 c=~)', (select bool_and(coalesce(e.value#>>'{v,tokens,c}','~') in ('~','')) from jsonb_array_elements(public.ansim_pull('ppl70','vvv000aaa1',0,1000)->'ops') e where e.value->>'k'='config' and e.value#>'{v,tokens}' is not null));
select public.ansim_push('ppl70','ccc000aaa2','[{"id":"cg-elder","t":8000,"k":"config","v":{"elder":"바뀐이름","cgName":"김"}}]');
select pg_temp.ok('32 요양보호사 가족 전용 설정(elder) 서버 차단 회귀', (select op#>'{v,elder}' is null and op#>>'{v,cgName}'='김' from ansim_ping_ops where room='ppl70' and op_id='cg-elder'));
select pg_temp.ok('33 보기(v) 쓰기 거절 회귀', pg_temp.err($q$select public.ansim_push('ppl70','vvv000aaa1','[{"id":"vv","t":1,"k":"slot","v":{}}]')$q$) like '%read-only%');
select pg_temp.ok('34 어르신 pull f=~ 회귀', (select bool_and(coalesce(e.value#>>'{v,tokens,f}','~') in ('~','')) from jsonb_array_elements(public.ansim_pull('ppl70','sss000aaa1',0,1000)->'ops') e where e.value->>'k'='config' and e.value#>'{v,tokens}' is not null));
select pg_temp.ok('31 없는 방도 people:true', (public.ansim_room('nope0000','x')->>'people')='true' and (public.ansim_room('nope0000','x')->>'exists')='false');
delete from ansim_ping_ops where room='ppl70'; delete from ansim_ping_rooms where id='ppl70';
