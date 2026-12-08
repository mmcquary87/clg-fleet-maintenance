-- Used by the set-user-active edge function when a user is deactivated: ends all of their
-- signed-in sessions (refresh tokens go with them) so the account is locked out as soon as
-- their current short-lived access token expires. Service role only.

create or replace function public.admin_revoke_user_sessions(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  delete from auth.sessions where user_id = p_user;
end;
$$;

revoke all on function public.admin_revoke_user_sessions(uuid) from public, anon, authenticated;
grant execute on function public.admin_revoke_user_sessions(uuid) to service_role;
