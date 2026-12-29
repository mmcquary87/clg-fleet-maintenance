-- New page: Find a shop (Fleet -> Find a shop) -- the breakdown flow as its own page: where is the breakdown, unit
-- number, what's the problem. Page key 'findShop', on by default for the roles that can run shop recommendations
-- (shopdb_can_recommend: admin, maintenance, mechanic, dispatcher, operations, safety); an admin can switch it per person
-- in Settings -> Page access like any other page.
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
    when p_key = 'findShop'   then p_role in ('dispatcher','maintenance','mechanic','safety','operations')
    when p_key = 'recruiting' then p_role = 'recruiter'
    when p_key = 'payrollAudit' then p_role = 'finance'
    else false end;
$$;

create or replace function public.my_pages()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(k, public.can_see_page(k)), '{}'::jsonb)
  from unnest(array['board','tracking','reloads','operations','workorders','receiptInbox','intake','spend','units','devices','vendors','insurance','inspections',
                    'roster','hometime','driverSafety','accountability','coaching','planning','dispatch','mechanic','recruiting','payrollAudit','findShop']) k;
$$;

create or replace function public.page_access_for_user(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_role text; v_flag boolean;
begin
  if not public.is_admin_user() then raise exception 'Admins only'; end if;
  select role::text, coalesce(can_use_mechanic_queue, false) into v_role, v_flag from public.profiles where id = p_user;
  return (select jsonb_object_agg(k, jsonb_build_object(
      'default', public.page_default_allowed(v_role, k, v_flag),
      'custom', o.allowed is not null,
      'allowed', coalesce(o.allowed, public.page_default_allowed(v_role, k, v_flag))))
    from unnest(array['board','tracking','reloads','operations','workorders','receiptInbox','intake','spend','units','devices','vendors','insurance','inspections',
                      'roster','hometime','driverSafety','accountability','coaching','planning','dispatch','mechanic','recruiting','payrollAudit','findShop']) k
    left join public.page_access_overrides o on o.user_id = p_user and o.page_key = k);
end $$;
