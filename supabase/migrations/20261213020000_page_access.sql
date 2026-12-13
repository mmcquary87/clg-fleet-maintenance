-- Per-user page visibility. Role still sets the DEFAULT for every page (so nothing changes until an admin flips a switch);
-- an admin can then turn any page on or off for one person (Settings -> Page access).
--
-- Enforced in the database (not just hidden in the menu) for the pages with sensitive data that have a clean gate:
--   dispatch  -> dispatch_can_view()  (all Dispatch screens, Next moves, Brain's dispatch panel inputs)
--   coaching  -> coaching_can_view()  (coaching recap + log)
--   insurance -> insurance_filings table (restrictive policy)
-- The other pages (Board, Spend, Units, ...) read tables that several pages share (e.g. work_orders feeds Board, Spend and
-- Work orders), so there the switch hides the page and menu item only. Company Brain keeps its own access table (brain_access).
-- Tightening to note: insurance_filings was readable by any signed-in user (incl. drivers/recruiters); the default now follows
-- the role list below. Drivers and recruiters keep their pinned single-purpose experience regardless.
--
-- BACK OUT: drop policy insurance_page_access on insurance_filings; restore dispatch_can_view() (20261212010000) and
--   coaching_can_view() (20261211010000); drop functions page_*, can_see_page, my_pages; drop tables page_access_overrides, page_access_log.

create table if not exists public.page_access_overrides (
  user_id     uuid not null references auth.users(id) on delete cascade,
  page_key    text not null,
  allowed     boolean not null,
  updated_by  text,
  updated_at  timestamptz not null default now(),
  primary key (user_id, page_key)
);
create table if not exists public.page_access_log (
  id         bigserial primary key,
  at         timestamptz not null default now(),
  actor      uuid,
  actor_name text,
  user_id    uuid,
  page_key   text,
  allowed    boolean,        -- null = reset to role default
  was_custom boolean
);
alter table public.page_access_overrides enable row level security;
alter table public.page_access_log enable row level security;
revoke all on public.page_access_overrides, public.page_access_log from anon;
revoke insert, update, delete on public.page_access_overrides, public.page_access_log from authenticated;

create or replace function public.is_admin_user()
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'); $$;
revoke all on function public.is_admin_user() from public, anon;
grant execute on function public.is_admin_user() to authenticated, service_role;

drop policy if exists page_access_overrides_select on public.page_access_overrides;
create policy page_access_overrides_select on public.page_access_overrides for select using (user_id = auth.uid() or public.is_admin_user());
drop policy if exists page_access_log_select on public.page_access_log;
create policy page_access_log_select on public.page_access_log for select using (public.is_admin_user());
grant select on public.page_access_overrides, public.page_access_log to authenticated;

-- Role defaults (what every role could see before this feature).
create or replace function public.page_default_allowed(p_role text, p_key text, p_mechanic_flag boolean default false)
returns boolean
language sql
immutable
as $$
  select case
    when p_role = 'admin' then true
    when p_key in ('board','tracking','reloads','operations','workorders','intake','spend','units','devices','vendors','inspections','roster','hometime','driverSafety','accountability')
      then p_role in ('dispatcher','mechanic','safety','operations','finance','viewer')
    when p_key in ('receiptInbox','insurance','planning') then p_role in ('dispatcher','safety','operations','finance','viewer')
    when p_key = 'dispatch'   then p_role in ('dispatcher','operations','planning_agent')
    when p_key = 'coaching'   then p_role in ('dispatcher','safety')
    when p_key = 'mechanic'   then p_role = 'mechanic' or p_mechanic_flag
    when p_key = 'recruiting' then p_role = 'recruiter'
    else false end;
$$;

create or replace function public.can_see_page(p_key text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and coalesce(
    (select o.allowed from public.page_access_overrides o where o.user_id = auth.uid() and o.page_key = p_key),
    (select public.page_default_allowed(p.role::text, p_key, coalesce(p.can_use_mechanic_queue, false)) from public.profiles p where p.id = auth.uid()),
    false);
$$;
revoke all on function public.can_see_page(text) from public, anon;
grant execute on function public.can_see_page(text) to authenticated, service_role;

create or replace function public.my_pages()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_object_agg(k, public.can_see_page(k)), '{}'::jsonb)
  from unnest(array['board','tracking','reloads','operations','workorders','receiptInbox','intake','spend','units','devices','vendors','insurance','inspections',
                    'roster','hometime','driverSafety','accountability','coaching','planning','dispatch','mechanic','recruiting']) k;
$$;
grant execute on function public.my_pages() to authenticated;

-- Admin: one person's pages -> {key: {allowed, default, custom}}
create or replace function public.page_access_for_user(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_role text; v_flag boolean;
begin
  if not public.is_admin_user() then raise exception 'Admins only'; end if;
  select role::text, coalesce(can_use_mechanic_queue, false) into v_role, v_flag from public.profiles where id = p_user;
  return (select jsonb_object_agg(k, jsonb_build_object(
      'default', public.page_default_allowed(v_role, k, v_flag),
      'custom', o.allowed is not null,
      'allowed', coalesce(o.allowed, public.page_default_allowed(v_role, k, v_flag))))
    from unnest(array['board','tracking','reloads','operations','workorders','receiptInbox','intake','spend','units','devices','vendors','insurance','inspections',
                      'roster','hometime','driverSafety','accountability','coaching','planning','dispatch','mechanic','recruiting']) k
    left join public.page_access_overrides o on o.user_id = p_user and o.page_key = k);
end;
$$;

-- Admin: set a page on/off for a person. Setting it to the role default removes the override. Not on yourself.
create or replace function public.page_access_set(p_user uuid, p_key text, p_allowed boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_role text; v_flag boolean; v_def boolean; v_had boolean;
begin
  if not public.is_admin_user() then raise exception 'Admins only'; end if;
  if p_user = auth.uid() then raise exception 'You can''t change your own page access'; end if;
  select role::text, coalesce(can_use_mechanic_queue, false) into v_role, v_flag from public.profiles where id = p_user;
  if v_role is null then raise exception 'User not found'; end if;
  v_def := public.page_default_allowed(v_role, p_key, v_flag);
  select exists (select 1 from public.page_access_overrides where user_id = p_user and page_key = p_key) into v_had;
  if p_allowed = v_def then
    delete from public.page_access_overrides where user_id = p_user and page_key = p_key;
  else
    insert into public.page_access_overrides (user_id, page_key, allowed, updated_by) values (p_user, p_key, p_allowed, public.actor_name())
    on conflict (user_id, page_key) do update set allowed = excluded.allowed, updated_by = excluded.updated_by, updated_at = now();
  end if;
  insert into public.page_access_log (actor, actor_name, user_id, page_key, allowed, was_custom)
  values (auth.uid(), public.actor_name(), p_user, p_key, case when p_allowed = v_def then null else p_allowed end, v_had);
end;
$$;
revoke all on function public.page_access_for_user(uuid), public.page_access_set(uuid, text, boolean) from public, anon;
grant execute on function public.page_access_for_user(uuid), public.page_access_set(uuid, text, boolean) to authenticated;

-- Database enforcement for the sensitive pages.
create or replace function public.dispatch_can_view()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.role() = 'service_role'
    or (auth.role() = 'authenticated' and (public.can_see_page('dispatch') or public.brain_can('dispatch_fleet')));
$$;

create or replace function public.coaching_can_view()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.can_see_page('coaching');
$$;

drop policy if exists insurance_page_access on public.insurance_filings;
create policy insurance_page_access on public.insurance_filings as restrictive for all using (public.can_see_page('insurance')) with check (public.can_see_page('insurance'));
