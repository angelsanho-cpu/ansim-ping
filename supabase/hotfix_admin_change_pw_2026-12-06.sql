-- 핫픽스 (2026-12-06): 관리자 비밀번호 변경 400 — DELETE requires a WHERE clause
-- support_admin_change_pw 안의 WHERE 없는 DELETE가 pg_safeupdate에 막혀 400이 났습니다.
-- 이 블록만 SQL 편집기에서 실행하면 support_admin_v2.sql 전체 재실행 없이 반영됩니다.

create or replace function public.support_admin_change_pw(p_token text, p_old text, p_new text)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_bc text;
begin
  if not public.support__admin_tok(p_token) then
    raise exception 'admin auth' using errcode = '42501';
  end if;
  if p_new is null or length(p_new) < 10 or length(p_new) > 200 then
    raise exception 'weak password' using errcode = '22023';
  end if;
  select v into v_bc from public.support_admin_cfg where k = 'admin_bcrypt';
  if v_bc is null or crypt(coalesce(p_old, ''), v_bc) <> v_bc then
    insert into public.support_admin_fail default values;
    return false;   -- 지금 비밀번호가 틀림
  end if;
  update public.support_admin_cfg set v = crypt(p_new, gen_salt('bf', 10)) where k = 'admin_bcrypt';
  -- 다른 기기의 입장권은 모두 끊습니다 (where true: WHERE 없는 DELETE는 pg_safeupdate가 400으로 막습니다)
  delete from public.support_admin_session where true;
  return true;
end;
$$;

revoke all on function public.support_admin_change_pw(text, text, text) from public;
grant execute on function public.support_admin_change_pw(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
