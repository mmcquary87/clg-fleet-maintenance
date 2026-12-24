-- Maintenance role = everything a dispatcher can do, plus the shop-database approvals (approve / do-not-use / merge
-- shops, already in shopdb_can_approve). Added so Debbie Rocha (equipment team, was dispatcher) keeps every page and
-- permission she had. Every place that named 'dispatcher' explicitly now names 'maintenance' too; the Mechanic queue is
-- on by default for maintenance.
create or replace function public.page_default_allowed(p_role text, p_key text, p_mechanic_flag boolean default false)
returns boolean language sql immutable set search_path = public, extensions as $$
  select case
    when p_role = 'admin' then true
    when p_key in ('board','tracking','reloads','operations','workorders','intake','spend','units','devices','vendors','inspections','roster','hometime','driverSafety','accountability')
      then p_role in ('dispatcher','maintenance','mechanic','safety','operations','finance','viewer')
    when p_key in ('receiptInbox','insurance','planning') then p_role in ('dispatcher','maintenance','safety','operations','finance','viewer')
    when p_key = 'dispatch'   then p_role in ('dispatcher','maintenance','operations','planning_agent')
    when p_key = 'coaching'   then p_role in ('dispatcher','maintenance','safety')
    when p_key = 'mechanic'   then p_role in ('mechanic','maintenance') or p_mechanic_flag
    when p_key = 'recruiting' then p_role = 'recruiter'
    when p_key = 'payrollAudit' then p_role = 'finance'
    else false end;
$$;

create or replace function public.can_manage_devices() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is null
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'dispatcher', 'maintenance', 'mechanic', 'operations', 'safety'));
$$;

create or replace function public.dispatch_can_decide() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.role() = 'authenticated'
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('dispatcher', 'maintenance', 'operations', 'admin'));
$$;

alter policy drivers_select_dispatcher_admin_safety on public.drivers
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = any (array['admin','dispatcher','maintenance','safety']::user_role[])));
alter policy planning_recommendations_select on public.planning_recommendations
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = any (array['admin','dispatcher','maintenance','operations']::user_role[])));
alter policy planning_recommendations_update on public.planning_recommendations
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = any (array['admin','dispatcher','maintenance','operations']::user_role[])))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = any (array['admin','dispatcher','maintenance','operations']::user_role[])));
