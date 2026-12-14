-- Security hardening (CIO review, Dec 14 2026).
-- 1. Views in public run with their owner's rights (they skip table RLS). Supabase grants the anon role SELECT on new objects by
--    default, and the anon key is public (it ships in the web bundle), so anyone could read driver_accountability_status,
--    driver_incident_detail, driver_safety_scorecard and ranked_leads WITHOUT logging in. The app is invite-only: nothing needs
--    anon access to a view. Revoke it from every public view, and stop future tables/views/functions from granting anon by default.
-- 2. Trigger-only security-definer functions should not be callable over the API.
-- 3. Pin search_path on public functions that don't set one (Supabase advisor 0011).
-- BACK OUT: grant select on <view> to anon; alter function ... reset search_path; alter default privileges ... grant ... to anon.

do $$
declare r record;
begin
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('v', 'm') loop
    execute format('revoke all on public.%I from anon', r.relname);
  end loop;
end $$;

alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon;

revoke execute on function public.handle_new_user() from anon, authenticated, public;
revoke execute on function public.prevent_profile_self_escalation() from anon, authenticated, public;
-- Only meaningful to a signed-in user; no reason for anon to call them.
revoke execute on function public.brain_entity_of(text) from anon, public;
revoke execute on function public.brain_my_access() from anon, public;
revoke execute on function public.is_planning_agent() from anon, public;
revoke execute on function public.my_pages() from anon, public;

do $$
declare r record;
begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f'
             and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
             and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute format('alter function %s set search_path = public, extensions', r.sig);
  end loop;
end $$;
