-- Company Brain (leadership page): access model, customer selection, agent registry, morning briefs, audit log,
-- and the data functions behind the two live panels (Dispatch & Fleet, Brokerage). Spec: COMPANY_BRAIN_SPEC.md.
--
-- Access: v1 is Michael only. brain_access holds one row per user per panel key ('owner' marks the owner, who can
-- change access and customers; 'page' and 'brief' gate the page and the brief). Everything is enforced here in
-- Postgres: tables have RLS and no direct write policies -- every change goes through a brain_* function that checks
-- the owner and writes brain_audit_log.
--
-- Governance (spec section 10): entities are labelled on every result; test customers and anything on
-- brain_exclusions (seeded with Silver Moon -- an owner-operator driver for CLG -- by customer or driver name) are left
-- out of every figure; loads dated after today are excluded; no thresholds or colours are computed here.
-- Departures from the spec (flagged in the build summary): customers are keyed by lower-cased NAME (loads carry no
-- customer id); CapLog freight is identified by the existing excluded_customers list (editable, it will grow);
-- brain_exclusions is an addition to the spec's data model; dispatch_can_view() also admits users with the
-- dispatch_fleet panel so the Dispatch views work for a non-admin Brain viewer later.
--
-- BACK OUT: select cron.unschedule('brain-morning-brief'); drop functions brain_*, run_brain_morning_brief; drop tables
--   brain_audit_log, brain_briefs, brain_customers, brain_exclusions, agents, brain_access; restore dispatch_can_view()
--   from 20261209050000.

create table if not exists public.brain_access (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id),
  panel_key   text not null check (panel_key in ('owner', 'page', 'brief', 'dispatch_fleet', 'brokerage', 'customers', 'finance', 'safety_people', 'maintenance')),
  can_view    boolean not null default false,
  granted_by  uuid references auth.users(id),
  updated_at  timestamptz not null default now(),
  unique (user_id, panel_key)
);

create table if not exists public.brain_customers (
  customer_id  text not null,                    -- v1: lower-cased customer name (Alvys loads carry no customer id)
  entity       text not null check (entity in ('clg_transportation', 'capital_logistics_group')),
  display_name text not null,
  on_dashboard boolean not null default false,
  is_top       boolean not null default false,
  sort_order   int,
  updated_by   uuid references auth.users(id),
  updated_at   timestamptz not null default now(),
  primary key (customer_id, entity)
);

create table if not exists public.agents (
  key          text primary key,
  department   text not null,
  entity       text,
  file_path    text not null,
  runs_in      text not null check (runs_in in ('clg_os', 'alvys_foundry', 'claude')),
  schedule     text,
  last_run_at  timestamptz,
  last_status  text check (last_status in ('ok', 'failed', 'not_live')),
  owner        uuid references auth.users(id)
);

create table if not exists public.brain_briefs (
  id            uuid primary key default gen_random_uuid(),
  brief_date    date not null,
  generated_at  timestamptz not null default now(),
  summarized    boolean not null default true,   -- false when the Claude summary failed and plain text was used
  items         jsonb not null                   -- [{list:'closed'|'stuck'|'needs_call', text, entity, panel_key, source_url, rank, dollars, customer}]
);
create index if not exists brain_briefs_date_idx on public.brain_briefs (brief_date desc, generated_at desc);

create table if not exists public.brain_audit_log (
  id      bigserial primary key,
  actor   uuid references auth.users(id),
  action  text not null,
  target  jsonb,
  at      timestamptz not null default now()
);

-- Names left out of every Brain figure (matched as a case-insensitive substring of the customer or driver name).
create table if not exists public.brain_exclusions (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('customer', 'driver')),
  pattern     text not null,
  note        text,
  active      boolean not null default true,
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now(),
  unique (kind, pattern)
);

-- ---- access helpers --------------------------------------------------------------------------------------------

create or replace function public.brain_is_owner()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and exists (select 1 from public.brain_access a where a.user_id = auth.uid() and a.panel_key = 'owner' and a.can_view);
$$;

-- A user sees a panel only with 'page' AND that panel's key (the owner sees everything).
create or replace function public.brain_can(p_panel text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    public.brain_is_owner()
    or (
      exists (select 1 from public.brain_access a where a.user_id = auth.uid() and a.panel_key = 'page' and a.can_view)
      and (p_panel = 'page' or exists (select 1 from public.brain_access a where a.user_id = auth.uid() and a.panel_key = p_panel and a.can_view))
    )
  );
$$;
revoke all on function public.brain_is_owner(), public.brain_can(text) from public, anon;
grant execute on function public.brain_is_owner(), public.brain_can(text) to authenticated, service_role;

-- The Dispatch views check dispatch_can_view(); let a Brain viewer with the Dispatch & Fleet panel through too.
create or replace function public.dispatch_can_view()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.role() = 'service_role'
    or (auth.role() = 'authenticated'
        and (exists (select 1 from public.profiles p where p.id = auth.uid()
                     and p.role in ('dispatcher', 'operations', 'admin', 'planning_agent'))
             or public.brain_can('dispatch_fleet')));
$$;

-- Test customers and Brain exclusions (Silver Moon). Used by every figure.
create or replace function public.brain_is_excluded(p_customer text, p_driver text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(p_customer, '') ~* '(^|[^a-z])test([^a-z]|$)'
    or exists (
      select 1 from public.brain_exclusions e
      where e.active and (
        (e.kind = 'customer' and p_customer is not null and p_customer ilike '%' || e.pattern || '%')
        or (e.kind = 'driver' and p_driver is not null and p_driver ilike '%' || e.pattern || '%')));
$$;
revoke all on function public.brain_is_excluded(text, text) from public, anon;
grant execute on function public.brain_is_excluded(text, text) to authenticated, service_role;

create or replace function public.brain_entity_of(p_customer text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case when public.is_excluded_customer(p_customer) then 'capital_logistics_group' else 'clg_transportation' end;
$$;
grant execute on function public.brain_entity_of(text) to authenticated, service_role;

-- ---- RLS: read-only for people, writes only through the functions below --------------------------------------

alter table public.brain_access enable row level security;
alter table public.brain_customers enable row level security;
alter table public.agents enable row level security;
alter table public.brain_briefs enable row level security;
alter table public.brain_audit_log enable row level security;
alter table public.brain_exclusions enable row level security;

drop policy if exists brain_access_select on public.brain_access;
create policy brain_access_select on public.brain_access for select using (user_id = auth.uid() or public.brain_is_owner());
drop policy if exists brain_customers_select on public.brain_customers;
create policy brain_customers_select on public.brain_customers for select using (public.brain_is_owner() or public.brain_can('customers'));
drop policy if exists agents_select on public.agents;
create policy agents_select on public.agents for select using (public.brain_can('page'));
drop policy if exists brain_briefs_select on public.brain_briefs;
create policy brain_briefs_select on public.brain_briefs for select using (public.brain_is_owner());   -- others read the filtered copy via brain_latest_brief()
drop policy if exists brain_audit_log_select on public.brain_audit_log;
create policy brain_audit_log_select on public.brain_audit_log for select using (public.brain_is_owner());
drop policy if exists brain_exclusions_select on public.brain_exclusions;
create policy brain_exclusions_select on public.brain_exclusions for select using (public.brain_is_owner());

revoke all on public.brain_access, public.brain_customers, public.agents, public.brain_briefs, public.brain_audit_log, public.brain_exclusions from anon;
revoke insert, update, delete on public.brain_access, public.brain_customers, public.agents, public.brain_briefs, public.brain_audit_log, public.brain_exclusions from authenticated;
grant select on public.brain_access, public.brain_customers, public.agents, public.brain_briefs, public.brain_audit_log, public.brain_exclusions to authenticated;

-- ---- owner-only changes (each one is written to brain_audit_log) -----------------------------------------------

create or replace function public.brain_audit(p_action text, p_target jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.brain_audit_log (actor, action, target) values (auth.uid(), p_action, p_target);
$$;
revoke all on function public.brain_audit(text, jsonb) from public, anon, authenticated;

create or replace function public.brain_my_access()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'is_owner', public.brain_is_owner(),
    'page', public.brain_can('page'),
    'brief', public.brain_can('brief'),
    'panels', jsonb_build_object(
      'dispatch_fleet', public.brain_can('dispatch_fleet'), 'brokerage', public.brain_can('brokerage'),
      'customers', public.brain_can('customers'), 'finance', public.brain_can('finance'),
      'safety_people', public.brain_can('safety_people'), 'maintenance', public.brain_can('maintenance')));
$$;
grant execute on function public.brain_my_access() to authenticated;

create or replace function public.brain_list_users()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.brain_is_owner() then return jsonb_build_object('error', 'owner_only'); end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', p.id, 'full_name', p.full_name, 'email', u.email, 'role', p.role,
      'is_owner', exists (select 1 from public.brain_access a where a.user_id = p.id and a.panel_key = 'owner' and a.can_view),
      'access', coalesce((select jsonb_object_agg(a.panel_key, a.can_view) from public.brain_access a where a.user_id = p.id and a.panel_key <> 'owner'), '{}'::jsonb)
    ) order by p.full_name)
    from public.profiles p join auth.users u on u.id = p.id
    where p.role not in ('driver', 'recruiter', 'planning_agent') and coalesce(u.banned_until < now(), true)), '[]'::jsonb);
end;
$$;

create or replace function public.brain_set_access(p_user uuid, p_panel text, p_can boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.brain_is_owner() then raise exception 'Only the owner can change Company Brain access'; end if;
  if p_panel = 'owner' then raise exception 'Ownership can''t be changed here'; end if;
  insert into public.brain_access (user_id, panel_key, can_view, granted_by, updated_at)
  values (p_user, p_panel, p_can, auth.uid(), now())
  on conflict (user_id, panel_key) do update set can_view = excluded.can_view, granted_by = auth.uid(), updated_at = now();
  perform public.brain_audit('access_changed', jsonb_build_object('user_id', p_user, 'panel_key', p_panel, 'can_view', p_can));
end;
$$;

create or replace function public.brain_set_customer(p_customer_id text, p_entity text, p_on boolean, p_top boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.brain_is_owner() then raise exception 'Only the owner can change Company Brain customers'; end if;
  update public.brain_customers set on_dashboard = p_on, is_top = (p_top and p_on), updated_by = auth.uid(), updated_at = now()
    where customer_id = p_customer_id and entity = p_entity;
  if not found then raise exception 'Customer not found'; end if;
  perform public.brain_audit('customer_changed', jsonb_build_object('customer_id', p_customer_id, 'entity', p_entity, 'on_dashboard', p_on, 'is_top', p_top and p_on));
end;
$$;

create or replace function public.brain_reorder_customers(p_entity text, p_ids text[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.brain_is_owner() then raise exception 'Only the owner can change Company Brain customers'; end if;
  update public.brain_customers c set sort_order = o.ord, updated_by = auth.uid(), updated_at = now()
    from unnest(p_ids) with ordinality as o(id, ord)
    where c.entity = p_entity and c.customer_id = o.id;
  perform public.brain_audit('customers_reordered', jsonb_build_object('entity', p_entity, 'count', coalesce(array_length(p_ids, 1), 0)));
end;
$$;

create or replace function public.brain_set_exclusion(p_kind text, p_pattern text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.brain_is_owner() then raise exception 'Only the owner can change Company Brain exclusions'; end if;
  if coalesce(btrim(p_pattern), '') = '' then raise exception 'Name is required'; end if;
  insert into public.brain_exclusions (kind, pattern, note, active, created_by) values (p_kind, btrim(p_pattern), nullif(btrim(p_note), ''), true, auth.uid())
  on conflict (kind, pattern) do update set active = true, note = coalesce(excluded.note, public.brain_exclusions.note);
  perform public.brain_audit('exclusion_added', jsonb_build_object('kind', p_kind, 'pattern', btrim(p_pattern)));
end;
$$;

create or replace function public.brain_remove_exclusion(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare r public.brain_exclusions%rowtype;
begin
  if not public.brain_is_owner() then raise exception 'Only the owner can change Company Brain exclusions'; end if;
  delete from public.brain_exclusions where id = p_id returning * into r;
  if found then perform public.brain_audit('exclusion_removed', jsonb_build_object('kind', r.kind, 'pattern', r.pattern)); end if;
end;
$$;

revoke all on function public.brain_list_users(), public.brain_set_access(uuid, text, boolean), public.brain_set_customer(text, text, boolean, boolean),
  public.brain_reorder_customers(text, text[]), public.brain_set_exclusion(text, text, text), public.brain_remove_exclusion(uuid) from public, anon;
grant execute on function public.brain_list_users(), public.brain_set_access(uuid, text, boolean), public.brain_set_customer(text, text, boolean, boolean),
  public.brain_reorder_customers(text, text[]), public.brain_set_exclusion(text, text, text), public.brain_remove_exclusion(uuid) to authenticated;

-- ---- live panel: Dispatch & Fleet (CLG Transportation) -----------------------------------------------------------
-- Reads the Dispatch module's views (Alvys trips/loads + Samsara hours): trucks short today = sum of the market gap
-- for today; drivers with hours = Flex + Normal drivers not on home time; load-board issues = open hygiene findings
-- dated today or earlier. Silver Moon / test customers are left out; flatbed freight and CapLog freight are already
-- excluded by those views.
create or replace function public.brain_dispatch_fleet()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '30s'
as $$
declare
  v_today date := (now() at time zone 'America/New_York')::date;
  v_short int; v_drivers int; v_issues int; v_markets jsonb; v_asof timestamptz;
begin
  if not public.brain_can('dispatch_fleet') then return jsonb_build_object('error', 'no_access'); end if;
  select coalesce(sum(gap), 0)::int into v_short from public.dispatch_market_pressure_v where day = v_today;
  select coalesce(jsonb_agg(jsonb_build_object('market', m.market, 'need', m.need, 'have', m.have, 'gap', m.gap) order by m.gap desc, m.need desc, m.market), '[]'::jsonb)
    into v_markets
    from (select market, need, have, gap from public.dispatch_market_pressure_v where day = v_today order by gap desc, need desc, market limit 8) m;
  select count(*)::int into v_drivers from public.dispatch_driver_capacity_v c
    where c.tier in ('Flex', 'Normal') and not coalesce(c.on_home_time, false) and not public.brain_is_excluded(null, c.driver_name);
  select count(*)::int into v_issues from public.dispatch_board_hygiene_v h
    where (h.at_time is null or (h.at_time at time zone 'America/New_York')::date <= v_today)
      and not public.brain_is_excluded(h.customer_name, h.driver_name);
  select max(synced_at) into v_asof from public.alvys_loads;
  return jsonb_build_object(
    'entity', 'clg_transportation', 'refreshed_at', now(), 'data_as_of', v_asof,
    'trucks_short_today', v_short, 'drivers_with_hours', v_drivers, 'load_board_issues', v_issues, 'markets', v_markets);
end;
$$;

-- ---- live panel: Brokerage (Capital Logistics Group) --------------------------------------------------------------
-- CapLog freight = loads for the customers on excluded_customers (CapLog is bringing its customers into Alvys, so
-- that list will grow). Margin is Pending: there are no brokerage transactions / carrier cost yet. "Not tracking" =
-- in-transit loads with no check call on record (no threshold is invented). Loads dated after today are excluded.
create or replace function public.brain_brokerage()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '30s'
as $$
declare
  v_today date := (now() at time zone 'America/New_York')::date;
  v_cutoff timestamptz := ((v_today + 1)::timestamp at time zone 'America/New_York');
  v_total int; v_covered int; v_untracked int; v_uncovered jsonb; v_asof timestamptz;
begin
  if not public.brain_can('brokerage') then return jsonb_build_object('error', 'no_access'); end if;
  with cl as (
    select l.load_number, l.customer_name, l.status, l.scheduled_pickup_at as pickup_at, l.customer_rate_amount as rate, l.stops
    from public.alvys_loads l
    where public.is_excluded_customer(l.customer_name) and not public.brain_is_excluded(l.customer_name, null)
      and l.scheduled_pickup_at < v_cutoff and l.scheduled_pickup_at >= now() - interval '14 days'
      and l.status not in ('Cancelled', 'Voided')
      and (l.status <> 'Open' or l.scheduled_pickup_at >= now() - interval '3 days')   -- an Open load older than 3 days is treated as stale, not uncovered
  )
  select
    (select count(*) from cl),
    (select count(*) from cl where (pickup_at at time zone 'America/New_York')::date = v_today and status <> 'Open'),
    (select count(*) from cl c where c.status = 'In Transit' and not exists (select 1 from public.alvys_check_calls k where k.load_number = c.load_number)),
    coalesce((select jsonb_agg(jsonb_build_object(
        'load_number', u.load_number, 'customer', u.customer_name, 'pickup_at', u.pickup_at, 'rate', u.rate,
        'pickup_city', (select s -> 'Address' ->> 'City' from jsonb_array_elements(u.stops) s where s ->> 'StopType' = 'Pickup' limit 1),
        'delivery_city', (select s -> 'Address' ->> 'City' from jsonb_array_elements(u.stops) s where s ->> 'StopType' = 'Delivery' limit 1)
      ) order by u.pickup_at) from (select * from cl where status = 'Open' order by pickup_at limit 8) u), '[]'::jsonb)
  into v_total, v_covered, v_untracked, v_uncovered;
  select max(synced_at) into v_asof from public.alvys_loads;
  return jsonb_build_object(
    'entity', 'capital_logistics_group', 'refreshed_at', now(), 'data_as_of', v_asof,
    'has_data', v_total > 0, 'loads_in_window', v_total,
    'loads_covered_today', v_covered, 'loads_not_tracking', v_untracked, 'uncovered', v_uncovered,
    'margin_state', 'pending', 'margin_note', 'No brokerage transactions yet');
end;
$$;

-- ---- header tiles + morning brief -----------------------------------------------------------------------------------

create or replace function public.brain_latest_brief()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare b public.brain_briefs%rowtype;
begin
  if not public.brain_can('brief') then return jsonb_build_object('error', 'no_access'); end if;
  select * into b from public.brain_briefs order by brief_date desc, generated_at desc limit 1;
  if not found then return jsonb_build_object('empty', true); end if;
  return jsonb_build_object('brief_date', b.brief_date, 'generated_at', b.generated_at, 'summarized', b.summarized,
    'items', coalesce((select jsonb_agg(i order by (i ->> 'rank')::int)
                       from jsonb_array_elements(b.items) i where public.brain_can(i ->> 'panel_key')), '[]'::jsonb));
end;
$$;

create or replace function public.brain_header()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare v_agents int; v_active int; v_needs int; br jsonb;
begin
  if not public.brain_can('page') then return jsonb_build_object('error', 'no_access'); end if;
  select count(*), count(*) filter (where last_status = 'ok') into v_agents, v_active from public.agents;
  br := public.brain_latest_brief();
  select count(*) into v_needs from jsonb_array_elements(coalesce(br -> 'items', '[]'::jsonb)) i where i ->> 'list' = 'needs_call';
  return jsonb_build_object('departments', 6, 'agents_total', v_agents, 'agents_active', v_active,
    'agent_jobs_today', null, 'agent_jobs_note', 'No agent run log yet', 'needs_your_call', v_needs, 'refreshed_at', now());
end;
$$;
grant execute on function public.brain_dispatch_fleet(), public.brain_brokerage(), public.brain_latest_brief(), public.brain_header() to authenticated;
revoke all on function public.brain_dispatch_fleet(), public.brain_brokerage(), public.brain_latest_brief(), public.brain_header() from public, anon;

-- Candidate items for the brief (service role only): the edge function ranks, summarizes and stores them. Brief
-- items from switched-off customers are left out; only the two live panels' sources are used in v1.
create or replace function public.brain_brief_inputs(p_since timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
set statement_timeout = '60s'
as $$
declare
  v_today date := (now() at time zone 'America/New_York')::date;
  v_cutoff timestamptz := ((v_today + 1)::timestamp at time zone 'America/New_York');
  closed jsonb; stuck jsonb; needs jsonb;
begin
  if auth.role() <> 'service_role' then raise exception 'service role only'; end if;
  -- customers that are NOT switched off (a customer with no row yet is treated as on)
  with loads as (
    select l.load_number, l.customer_name, l.status, l.customer_rate_amount as dollars, l.delivered_at, l.scheduled_pickup_at, l.stops
    from public.alvys_loads l
    where l.customer_name is not null and not public.brain_is_excluded(l.customer_name, null)
      and not exists (select 1 from public.brain_customers c where c.customer_id = lower(btrim(l.customer_name)) and c.entity = public.brain_entity_of(l.customer_name) and not c.on_dashboard)
  )
  select
    coalesce((select jsonb_agg(x order by (x ->> 'dollars')::numeric desc nulls last) from (
      select jsonb_build_object('list', 'closed', 'entity', public.brain_entity_of(customer_name),
        'panel_key', case when public.brain_entity_of(customer_name) = 'capital_logistics_group' then 'brokerage' else 'dispatch_fleet' end,
        'customer', customer_name, 'load_number', load_number, 'dollars', coalesce(dollars, 0), 'source_url', 'tracking',
        'fact', 'Load ' || load_number || ' for ' || customer_name || ' was delivered') x
      from loads where delivered_at > p_since and delivered_at <= now() and status in ('Delivered', 'Invoiced', 'Completed', 'Paid')
      order by dollars desc nulls last limit 10) q), '[]'::jsonb),
    coalesce((select jsonb_agg(x order by (x ->> 'dollars')::numeric desc nulls last) from (
      select jsonb_build_object('list', 'stuck', 'entity', 'clg_transportation', 'panel_key', 'dispatch_fleet',
        'customer', h.customer_name, 'load_number', h.load_number, 'dollars', coalesce(l.customer_rate_amount, 0), 'source_url', 'dispatchCleanup',
        'fact', 'Load ' || h.load_number || ' (' || coalesce(h.customer_name, 'unknown customer') || '): ' || coalesce(h.detail, 'scorecard risk')) x
      from public.dispatch_board_hygiene_v h left join public.alvys_loads l on l.load_number = h.load_number
      where h.issue_type = 'scorecard_risk' and not public.brain_is_excluded(h.customer_name, h.driver_name)
        and not exists (select 1 from public.brain_customers c where c.customer_id = lower(btrim(h.customer_name)) and c.entity = 'clg_transportation' and not c.on_dashboard)
      order by l.customer_rate_amount desc nulls last limit 10) q), '[]'::jsonb) || coalesce((select jsonb_agg(jsonb_build_object('list', 'stuck', 'entity', 'capital_logistics_group', 'panel_key', 'brokerage',
        'customer', c.customer_name, 'load_number', c.load_number, 'dollars', coalesce(c.dollars, 0), 'source_url', 'tracking',
        'fact', 'Load ' || c.load_number || ' (' || c.customer_name || ') is in transit with no check call on record')) from (
        select * from loads l2 where l2.status = 'In Transit' and public.brain_entity_of(l2.customer_name) = 'capital_logistics_group'
          and not exists (select 1 from public.alvys_check_calls k where k.load_number = l2.load_number) order by dollars desc nulls last limit 5) c), '[]'::jsonb),
    coalesce((select jsonb_agg(x) from (
      select jsonb_build_object('list', 'needs_call', 'entity', 'clg_transportation', 'panel_key', 'dispatch_fleet', 'customer', null,
        'dollars', coalesce(p.total_revenue, 0), 'source_url', 'dispatchChains',
        'fact', 'Proposed chain for ' || p.driver_name || ': ' || (select count(*) from public.chain_proposal_legs g where g.proposal_id = p.id) || case when (select count(*) from public.chain_proposal_legs g2 where g2.proposal_id = p.id) = 1 then ' load' else ' loads' end || ', about $' || to_char(round(coalesce(p.total_revenue, 0)), 'FM999,999,990') || ' -- accept or reject') x
      from public.chain_proposals p where p.status = 'proposed' and exists (select 1 from public.chain_proposal_legs g where g.proposal_id = p.id)
      order by p.total_revenue desc nulls last limit 5) q), '[]'::jsonb)
    || coalesce((select jsonb_agg(jsonb_build_object('list', 'needs_call', 'entity', 'clg_transportation', 'panel_key', 'dispatch_fleet', 'customer', null,
        'dollars', 0, 'source_url', 'planningRecommendations', 'fact', 'Planning recommendation awaiting accept or dismiss: ' || r.title)) from (
        select title from public.planning_recommendations where status = 'open' order by priority desc nulls last, created_at desc limit 3) r), '[]'::jsonb)
    || coalesce((select jsonb_agg(jsonb_build_object('list', 'needs_call', 'entity', 'capital_logistics_group', 'panel_key', 'brokerage',
        'customer', c.customer_name, 'load_number', c.load_number, 'dollars', coalesce(c.dollars, 0), 'source_url', 'tracking',
        'fact', 'Load ' || c.load_number || ' (' || c.customer_name || ') is uncovered and due today or earlier -- cover, counter or pass')) from (
        select * from loads l3 where l3.status = 'Open' and public.brain_entity_of(l3.customer_name) = 'capital_logistics_group'
          and l3.scheduled_pickup_at < v_cutoff and l3.scheduled_pickup_at >= now() - interval '3 days' order by dollars desc nulls last limit 5) c), '[]'::jsonb)
  into closed, stuck, needs;
  return jsonb_build_object('closed', closed, 'stuck', stuck, 'needs_call', needs, 'since', p_since, 'built_at', now());
end;
$$;
revoke all on function public.brain_brief_inputs(timestamptz) from public, anon, authenticated;
grant execute on function public.brain_brief_inputs(timestamptz) to service_role;

-- ---- seeds ----------------------------------------------------------------------------------------------------------

-- Silver Moon is an owner-operator driver for CLG: left out of every figure (add the driver's actual name in
-- Settings > Company Brain if the Alvys driver record is named differently).
insert into public.brain_exclusions (kind, pattern, note) values
  ('customer', 'Silver Moon', 'Silver Moon Transportation -- excluded from all Company Brain figures (spec section 10)'),
  ('driver', 'Silver Moon', 'Silver Moon Transportation -- excluded from all Company Brain figures (spec section 10)')
on conflict (kind, pattern) do nothing;

-- Michael McQuary is the only user, with every panel on.
insert into public.brain_access (user_id, panel_key, can_view, granted_by)
select 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'::uuid, k, true, 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'::uuid
from unnest(array['owner', 'page', 'brief', 'dispatch_fleet', 'brokerage', 'customers', 'finance', 'safety_people', 'maintenance']) k
where exists (select 1 from auth.users where id = 'ab45505f-2444-43b5-bd2c-c27ac4b7b454')
on conflict (user_id, panel_key) do nothing;

-- Customers: everyone seen in the last 365 days; per entity, the top 10 by revenue over the last 90 days are Top + On.
insert into public.brain_customers (customer_id, entity, display_name, on_dashboard, is_top, sort_order)
with seen as (
  select btrim(l.customer_name) as name,
    sum(coalesce(l.customer_rate_amount, 0)) filter (where l.scheduled_pickup_at >= now() - interval '90 days' and l.scheduled_pickup_at <= now()) as rev90
  from public.alvys_loads l
  where l.customer_name is not null and btrim(l.customer_name) <> '' and l.scheduled_pickup_at >= now() - interval '365 days'
    and l.status not in ('Cancelled', 'Voided')
  group by 1
), classified as (
  select name, coalesce(rev90, 0) as rev90, public.brain_entity_of(name) as entity from seen where not public.brain_is_excluded(name, null)
), ranked as (
  select c.*, row_number() over (partition by entity order by rev90 desc, name) as rk from classified c
)
select lower(name), entity, name, (rk <= 10 and rev90 > 0), (rk <= 10 and rev90 > 0), rk::int from ranked
on conflict (customer_id, entity) do nothing;

-- Agent registry (spec section 7). The Foundry agents aren't named in the spec yet, so none are seeded.
insert into public.agents (key, department, entity, file_path, runs_in, schedule, last_status, owner) values
  ('clg-market-pressure',   'dispatch_fleet', 'clg_transportation',       'agents/dispatch_fleet/clg-market-pressure.md',   'claude', null, 'not_live', 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'),
  ('clg-driver-capacity',   'dispatch_fleet', 'clg_transportation',       'agents/dispatch_fleet/clg-driver-capacity.md',   'claude', null, 'not_live', 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'),
  ('clg-load-hygiene',      'dispatch_fleet', 'clg_transportation',       'agents/dispatch_fleet/clg-load-hygiene.md',      'claude', null, 'not_live', 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'),
  ('clg-load-chain-builder','dispatch_fleet', 'clg_transportation',       'agents/dispatch_fleet/clg-load-chain-builder.md','claude', null, 'not_live', 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'),
  ('clg-disruption-replan', 'dispatch_fleet', 'clg_transportation',       'agents/dispatch_fleet/clg-disruption-replan.md', 'claude', null, 'not_live', 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'),
  ('clg-split-load-status', 'dispatch_fleet', 'clg_transportation',       'agents/dispatch_fleet/clg-split-load-status.md', 'claude', null, 'not_live', 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'),
  ('dispatch-opportunity',  'dispatch_fleet', 'clg_transportation',       'agents/dispatch_fleet/dispatch-opportunity.md',  'claude', null, 'not_live', 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'),
  ('clg-gap-sourcing',      'brokerage',      'capital_logistics_group',  'agents/brokerage/clg-gap-sourcing.md',           'claude', null, 'not_live', 'ab45505f-2444-43b5-bd2c-c27ac4b7b454')
on conflict (key) do nothing;

-- Morning brief: weekdays 6:30 AM Eastern. pg_cron is UTC, so it fires at 10:30 and 11:30 UTC and the wrapper only
-- proceeds in the 6 o'clock hour Eastern (10:30 UTC in summer, 11:30 UTC in winter).
create or replace function public.run_brain_morning_brief()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare et timestamp := now() at time zone 'America/New_York'; rid bigint;
begin
  if extract(dow from et) in (0, 6) or extract(hour from et) <> 6 then
    return jsonb_build_object('skipped', 'not a weekday 6:30 AM Eastern');
  end if;
  select net.http_post(
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/brain-morning-brief',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{}'::jsonb) into rid;
  return jsonb_build_object('requested', rid);
end;
$$;
revoke all on function public.run_brain_morning_brief() from public, anon, authenticated;
grant execute on function public.run_brain_morning_brief() to service_role;

select cron.unschedule('brain-morning-brief') where exists (select 1 from cron.job where jobname = 'brain-morning-brief');
select cron.schedule('brain-morning-brief', '30 10,11 * * 1-5', $cron$select public.run_brain_morning_brief();$cron$);
