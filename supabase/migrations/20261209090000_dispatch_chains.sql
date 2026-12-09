-- Dispatch > Chains (record-only): tables for proposed driver chains, plus revenue/deadhead columns on
-- the load facts view the chain builder reads.
--
-- dispatch-build-chains (edge function) writes a run + one proposal per chained driver + its legs. A
-- planner Accepts or Rejects a proposal on the Chains screen. In this phase ACCEPT ONLY RECORDS THE
-- DECISION HERE -- nothing is written to Alvys (that needs the narrow write key + a Rules switch, later).
-- Building a new run supersedes earlier proposals that are still "proposed"; accepted ones are kept.
--
-- dispatch_can_decide(): who may accept/reject -- dispatcher / operations / admin (not the external
-- planning agent, which can read but never decide).
--
-- BACK OUT: drop table chain_proposal_legs, chain_proposals, chain_runs; drop function dispatch_can_decide();
--           re-run dispatch_load_facts_v from 20261209070000.

insert into public.dispatch_rules (key, category, label, value_num, unit, note, confirmed, sort_order) values
  ('replan_min_savings_miles', 'constant', 'Re-plan a dispatched load only if it saves', 75, 'deadhead miles', 'ASSUMPTION added by the build: a Dispatched load (driver already told) is offered to a different driver only when that driver''s deadhead is at least this many miles shorter', false, 176),
  ('chain_max_legs', 'constant', 'Chain length', 4, 'loads', 'The skill builds each driver''s next 2-4 moves', true, 177),
  ('chain_rev_floor_per_mile', 'constant', 'Chain score: revenue per mile floor', 2.00, '$ / total mile', 'PROPOSED: +10 points for every $0.50 per total mile above this', false, 245),
  ('chain_deadhead_penalty_per_10mi', 'constant', 'Chain score: deadhead penalty', 1, 'points per 10 mi', 'PROPOSED', false, 246),
  ('chain_weight_tn_south_fl', 'constant', 'Chain score: TN to South Florida while Louisville is short', -15, 'points', 'PROPOSED', false, 247)
on conflict (key) do nothing;

create or replace function public.dispatch_can_decide()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.role() = 'authenticated'
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('dispatcher', 'operations', 'admin'));
$$;
revoke all on function public.dispatch_can_decide() from public, anon;
grant execute on function public.dispatch_can_decide() to authenticated;

create table if not exists public.chain_runs (
  id               uuid primary key default gen_random_uuid(),
  run_at           timestamptz not null default now(),
  run_by           text,
  drivers_chained  integer not null default 0,
  loads_used       integer not null default 0,
  gap_lanes        integer not null default 0,
  params           jsonb
);

create table if not exists public.chain_proposals (
  id               uuid primary key default gen_random_uuid(),
  run_id           uuid not null references public.chain_runs(id) on delete cascade,
  driver_id        text,
  driver_name      text not null,
  tier             text,
  empty_point      text,
  empty_time       timestamptz,
  hours_at_empty   numeric,
  total_revenue    numeric,
  total_miles      numeric,
  total_deadhead   numeric,
  rev_per_mile     numeric,
  ends_at          text,
  gap_lane         text,
  wall_reason      text,
  status           text not null default 'proposed' check (status in ('proposed', 'accepted', 'rejected', 'superseded')),
  decided_by       text,
  decided_at       timestamptz,
  created_at       timestamptz not null default now()
);

create table if not exists public.chain_proposal_legs (
  id                 uuid primary key default gen_random_uuid(),
  proposal_id        uuid not null references public.chain_proposals(id) on delete cascade,
  seq                integer not null,
  load_number        text not null,
  customer_name      text,
  pickup_city        text,
  pickup_state       text,
  pickup_at          timestamptz,
  delivery_city      text,
  delivery_state     text,
  delivery_at        timestamptz,
  deadhead_miles     numeric,
  loaded_miles       numeric,
  revenue            numeric,
  score              numeric,
  why                text,
  load_status        text,
  replan_from_driver text,
  hours_left         numeric
);

create index if not exists idx_chain_proposals_run on public.chain_proposals (run_id);
create index if not exists idx_chain_proposals_status on public.chain_proposals (status);
create index if not exists idx_chain_legs_proposal on public.chain_proposal_legs (proposal_id, seq);

alter table public.chain_runs enable row level security;
alter table public.chain_proposals enable row level security;
alter table public.chain_proposal_legs enable row level security;

drop policy if exists chain_runs_select on public.chain_runs;
create policy chain_runs_select on public.chain_runs for select using (public.dispatch_can_view());
drop policy if exists chain_proposals_select on public.chain_proposals;
create policy chain_proposals_select on public.chain_proposals for select using (public.dispatch_can_view());
drop policy if exists chain_legs_select on public.chain_proposal_legs;
create policy chain_legs_select on public.chain_proposal_legs for select using (public.dispatch_can_view());

-- Planners record a decision; they can't edit the plan itself (only status/decided_*), enforced by a trigger.
drop policy if exists chain_proposals_decide on public.chain_proposals;
create policy chain_proposals_decide on public.chain_proposals for update
  using (public.dispatch_can_decide()) with check (public.dispatch_can_decide());

create or replace function public.chain_proposals_only_decide()
returns trigger
language plpgsql
as $$
begin
  if auth.role() = 'service_role' then
    return new;
  end if;
  new.run_id := old.run_id; new.driver_id := old.driver_id; new.driver_name := old.driver_name; new.tier := old.tier;
  new.empty_point := old.empty_point; new.empty_time := old.empty_time; new.hours_at_empty := old.hours_at_empty;
  new.total_revenue := old.total_revenue; new.total_miles := old.total_miles; new.total_deadhead := old.total_deadhead;
  new.rev_per_mile := old.rev_per_mile; new.ends_at := old.ends_at; new.gap_lane := old.gap_lane;
  new.wall_reason := old.wall_reason; new.created_at := old.created_at;
  return new;
end;
$$;
drop trigger if exists trg_chain_proposals_only_decide on public.chain_proposals;
create trigger trg_chain_proposals_only_decide before update on public.chain_proposals
  for each row execute function public.chain_proposals_only_decide();

-- Load facts: add revenue + the Alvys-provided deadhead of an already-assigned trip.
create or replace view public.dispatch_load_facts_v as
select
  l.load_number, l.customer_name, l.status, l.loaded_miles,
  l.scheduled_pickup_at as pickup_at,
  coalesce(l.delivery_appointment_at, l.scheduled_delivery_at) as delivery_at,
  l.picked_up_at, l.original_lbt,
  coalesce(l.original_lbt, l.scheduled_pickup_at) as lbt,
  pu.city as pickup_city, pu.state as pickup_state, pu.lat as pickup_lat, pu.lng as pickup_lng,
  de.city as delivery_city, de.state as delivery_state, de.lat as delivery_lat, de.lng as delivery_lng,
  de.win_begin as delivery_window_begin, de.win_end as delivery_window_end,
  pu.win_begin as pickup_window_begin, pu.win_end as pickup_window_end,
  t.driver_id, d.name as driver_name,
  l.customer_rate_amount, l.linehaul_amount, t.trip_empty_miles
from public.alvys_loads l
left join lateral (
  select s -> 'Address' ->> 'City' as city, s -> 'Address' ->> 'State' as state,
         nullif(s -> 'Coordinates' ->> 'Latitude', '')::numeric as lat,
         nullif(s -> 'Coordinates' ->> 'Longitude', '')::numeric as lng,
         nullif(s -> 'StopWindow' ->> 'Begin', '')::timestamptz as win_begin,
         nullif(s -> 'StopWindow' ->> 'End', '')::timestamptz as win_end
  from jsonb_array_elements(l.stops) with ordinality e(s, ord)
  where s ->> 'StopType' = 'Pickup' order by ord asc limit 1
) pu on true
left join lateral (
  select s -> 'Address' ->> 'City' as city, s -> 'Address' ->> 'State' as state,
         nullif(s -> 'Coordinates' ->> 'Latitude', '')::numeric as lat,
         nullif(s -> 'Coordinates' ->> 'Longitude', '')::numeric as lng,
         nullif(s -> 'StopWindow' ->> 'Begin', '')::timestamptz as win_begin,
         nullif(s -> 'StopWindow' ->> 'End', '')::timestamptz as win_end
  from jsonb_array_elements(l.stops) with ordinality e(s, ord)
  where s ->> 'StopType' = 'Delivery' order by ord desc limit 1
) de on true
left join lateral (
  select dat.driver_id, dat.empty_miles as trip_empty_miles from public.driver_active_trips dat where dat.load_number = l.load_number limit 1
) t on true
left join public.drivers d on d.id = t.driver_id
where l.status in ('Open', 'Covered', 'Dispatched', 'Queued', 'Reserved')
  and l.synced_at >= now() - interval '3 hours'
  and coalesce(l.customer_name, '') !~* '(^|[^a-z])test([^a-z]|$)'
  and public.dispatch_can_view();

revoke all on public.dispatch_load_facts_v from anon;
grant select on public.dispatch_load_facts_v to authenticated;

