-- Dispatch Planning module, phase 1 foundation (spec: "CLG OS -- Dispatch Planning Module Spec").
--
--  * dispatch_rules: ONE rules library every dispatch screen reads (constants, conventions, facility
--    rules), seeded from the planning skills' clg-rules.md. A facility change is one edit here.
--    Rows marked confirmed=false are the proposed placeholders the spec lists as open decisions
--    until Michael confirms them.
--  * alvys_loads.original_lbt: written once, the first time a load's ship (scheduled pickup) time
--    moves, so the original load-by time is never lost. (LBT is taken to be the load's scheduled
--    pickup/ship time -- listed as an assumption in the spec's open decisions.)
--  * dispatch_can_view(): who may see dispatch screens/data -- dispatchers, operations, admins and the
--    external planning agent. Not mechanics, drivers, recruiters, finance or viewers.
--
-- Decision support only: nothing here writes to Alvys or contacts anyone.
-- BACK OUT: drop table dispatch_rules; alter table alvys_loads drop column original_lbt, drop column
--           original_lbt_set_at; drop function dispatch_can_view();

create or replace function public.dispatch_can_view()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.role() = 'authenticated'
    and exists (select 1 from public.profiles p where p.id = auth.uid()
                and p.role in ('dispatcher', 'operations', 'admin', 'planning_agent'));
$$;

revoke all on function public.dispatch_can_view() from public, anon;
grant execute on function public.dispatch_can_view() to authenticated;

create table if not exists public.dispatch_rules (
  key         text primary key,
  category    text not null check (category in ('constant', 'convention', 'facility')),
  label       text not null,
  value_num   numeric,
  value_text  text,
  unit        text,
  note        text,
  confirmed   boolean not null default false,
  sort_order  integer not null default 100,
  updated_at  timestamptz not null default now(),
  updated_by  text
);

alter table public.dispatch_rules enable row level security;

drop policy if exists dispatch_rules_select on public.dispatch_rules;
create policy dispatch_rules_select on public.dispatch_rules
  for select using (public.dispatch_can_view());

-- Editor ownership is an open decision (Michael only, or ops leads too); admins until it's answered.
drop policy if exists dispatch_rules_write on public.dispatch_rules;
create policy dispatch_rules_write on public.dispatch_rules
  for all using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

insert into public.dispatch_rules (key, category, label, value_num, value_text, unit, note, confirmed, sort_order) values
  -- Planning constants (confirmed on the Oct 9 call)
  ('planning_speed_mph',            'constant', 'Planning speed',                      55,   null, 'mph',  'Safe number to plan off of',                               true,  10),
  ('hours_safety_factor',           'constant', 'Hours safety factor',                 0.9,  null, 'ratio','Applied to every range calculation (90% of available hours)', true, 20),
  ('scorecard_grace_business_days', 'constant', 'Scorecard grace',                     2,    null, 'business days', 'Business days past original LBT before the load hits the customer scorecard', true, 30),
  ('planning_window_days',          'constant', 'Planning window',                     7,    null, 'days', 'Planner view setting',                                     true,  40),
  ('target_loads_per_week',         'constant', 'Target volume',                       35,   null, 'loads/week', '5 loads a day',                                      true,  50),
  ('drivers_needed_min',            'constant', 'Efficient drivers needed (low)',      12,   null, 'drivers', 'To cover the target volume',                            true,  60),
  ('drivers_needed_max',            'constant', 'Efficient drivers needed (high)',     15,   null, 'drivers', 'To cover the target volume',                            true,  70),
  ('jax_louisville_transit_hours',  'constant', 'Jax to Louisville transit',           27,   null, 'hours', '26-28 hrs; about 700 mi, roughly 1.5 days',               true,  80),
  ('early_load_min_hours',          'constant', 'DHL/Mizcon early-load notice',        48,   null, 'hours', 'Early-load requests need 48 hrs before ship time',        true,  90),
  -- Proposed placeholders (open decisions in the spec)
  ('tier_flex_min_hours',           'constant', 'Driver tier: Flex at or above',       40,   null, 'hrs at empty', 'PROPOSED cut-off, not yet confirmed',              false, 110),
  ('tier_tight_max_hours',          'constant', 'Driver tier: Tight below',            15,   null, 'hrs at empty', 'PROPOSED cut-off, not yet confirmed',              false, 120),
  ('stretch_normal_hours',          'constant', 'Stretch flag: Normal driver with',    30,   null, 'hrs at empty', 'PROPOSED -- or the recap rule below',              false, 130),
  ('stretch_recap_hours',           'constant', 'Stretch flag: recap returning',       10,   null, 'recap hrs within 24 hrs', 'PROPOSED',                              false, 140),
  ('max_deadhead_miles',            'constant', 'Max deadhead',                        150,  null, 'miles', 'PROPOSED',                                                 false, 150),
  ('market_radius_miles',           'constant', 'Market supply radius',                100,  null, 'miles', 'PROPOSED',                                                 false, 160),
  ('road_distance_factor',          'constant', 'Road miles vs straight line',         1.2,  null, 'ratio', 'ASSUMPTION added by the build: straight-line miles x this = estimated road miles to the empty point', false, 170),
  ('rate_counter_band_pct',         'constant', 'Rate verdict: Counter band',          15,   null, '% below benchmark', 'PROPOSED',                                     false, 180),
  ('refresh_minutes',               'constant', 'Alvys / Samsara refresh',             15,   null, 'minutes', 'PROPOSED',                                               false, 190),
  ('chain_weight_gap',              'constant', 'Chain score: fills a market gap',     30,   null, 'points', 'PROPOSED',                                                false, 200),
  ('chain_weight_past_lbt',         'constant', 'Chain score: past LBT',               25,   null, 'points', 'PROPOSED',                                                false, 210),
  ('chain_weight_loaded_trailer',   'constant', 'Chain score: loaded trailer',         15,   null, 'points', 'PROPOSED',                                                false, 220),
  ('chain_weight_alabama',          'constant', 'Chain score: Alabama',                -20,  null, 'points', 'PROPOSED ("waste of time")',                              false, 230),
  ('chain_weight_mendez_late',      'constant', 'Chain score: Mendez late risk',       -15,  null, 'points', 'PROPOSED',                                                false, 240),
  -- Conventions
  ('conv.board_colors',   'convention', 'Board colors',        null, 'Yellow = assigned/covered (tentative, driver not told). Blue = dispatched (driver confirmed). This module only ever proposes yellow.', null, null, true, 300),
  ('conv.unknown_time',   'convention', 'Unknown time',        null, 'Enter ideal time + :01 (e.g. 08:01) and tag "Review - ideal time". Any :01 time is unconfirmed.', null, null, true, 310),
  ('conv.no_appointment', 'convention', '23:59 delivery',      null, 'No appointment set yet.', null, null, true, 320),
  ('conv.fcfs_window',    'convention', '0001-2359 window',    null, 'First-come, first-served / 24-hour facility -- not a missing appointment.', null, null, true, 330),
  ('conv.hook',           'convention', '"Hook" in market',    null, 'Trailer is dropped at a yard; the driver bobtails in and grabs it, no empty trailer.', null, null, true, 340),
  ('conv.trailer_on_load','convention', 'Trailer on a load',   null, 'Treat a trailer assigned on the load as loaded (verify on the portal).', null, null, true, 350),
  ('conv.time_adjust',    'convention', 'Time adjustments',    null, 'Change appointment/requested time to the driver ETA only when a load goes open to covered. Keep warehouse hours in a note.', null, null, true, 360),
  ('conv.lbt',            'convention', 'LBT',                 null, 'When a ship date moves, save the original load-by time first (alvys_loads.original_lbt does this automatically).', null, null, true, 370),
  -- Facility and customer rules
  ('facility.crossville', 'facility', 'Crossville, TN (Geodis - Eric)', null, 'Never ask to change a delivery, even noon to 2pm; he pulls loads without warning. Never propose a time change; plan to the set appointment.', null, null, true, 400),
  ('facility.louisville_outbound','facility','Louisville outbound', null, 'CLG controls delivery appointments; may propose earlier/later delivery requests.', null, null, true, 410),
  ('facility.publix',     'facility', 'Publix (Louisville-controlled loads)', null, 'Can request earlier delivery (e.g. 6-8am). Propose only after the driver confirms by phone.', null, null, true, 420),
  ('facility.palatka',    'facility', 'Palatka',               null, 'Loads go out of order; no influence by email; Owasso loads originate here. Re-check loaded status; never assume load order.', null, null, true, 430),
  ('facility.dhl_mizcon', 'facility', 'DHL / Mizcon (Louisville)', null, 'Early-load requests need 48 hrs before ship time; inside that costs Mizcon money. Flag early-load opportunities more than 48 hrs out.', null, null, true, 440),
  ('facility.st_marys',   'facility', 'St. Mary''s',           null, 'Closes 2pm Friday; flex only when loads first hit the board. Friday pressure alert by 10am.', null, null, true, 450),
  ('facility.pfister',    'facility', 'Pfister (Lexington)',   null, 'New contact (Ibrahim) is strict; no work-ins; appointments far out. Treat appointments as fixed.', null, null, true, 460),
  ('facility.gp_plant',   'facility', 'GP plant',              null, 'First-come 24 hrs, but zero plant loads lately. Assume no plant capacity.', null, null, true, 470),
  ('facility.mendez_ajc', 'facility', 'Mendez / AJC',          null, '8am-2pm appointments; about $150 late fee; no lumper. Flag late-fee risk; tag the lane for bid review.', null, null, true, 480),
  ('facility.dollar_tree','facility', 'Dollar Tree',           null, 'Appointments are set by Kayla in C3. A 23:59 load becomes a task to Kayla with the preferred time.', null, null, true, 490),
  ('facility.tn_south_fl','facility', 'Tennessee to South Florida (e.g. Pompano)', null, 'Weak lane; about $4,000 on about 1,050 mi still hurts capacity. Lower priority when Louisville is short.', null, null, true, 500),
  ('facility.alabama',    'facility', 'Alabama',               null, '"Waste of time" -- penalize in chain scoring.', null, null, true, 510),
  ('facility.kbx',        'facility', 'KBX',                   null, 'Duplicate contract rates in Alvys (auto-bill, so billing is fine). Ignore duplicate rates when rating.', null, null, true, 520),
  ('facility.split_loads','facility', 'Split loads (Alvys)',   null, 'Last check call can be missing (known Alvys bug, ticket open). Do not read it as a tracking failure.', null, null, true, 530)
on conflict (key) do nothing;

-- Original LBT: saved once, when the ship (scheduled pickup) time first moves.
alter table public.alvys_loads
  add column if not exists original_lbt timestamptz,
  add column if not exists original_lbt_set_at timestamptz;

comment on column public.alvys_loads.original_lbt is
  'The load''s scheduled pickup (ship) time as first seen, saved the first time it moves. Never overwritten once set.';

create or replace function public.alvys_loads_save_original_lbt()
returns trigger
language plpgsql
as $$
begin
  if old.original_lbt is not null then
    new.original_lbt := old.original_lbt;
    new.original_lbt_set_at := old.original_lbt_set_at;
  elsif old.scheduled_pickup_at is not null
        and new.scheduled_pickup_at is distinct from old.scheduled_pickup_at then
    new.original_lbt := old.scheduled_pickup_at;
    new.original_lbt_set_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_alvys_loads_save_original_lbt on public.alvys_loads;
create trigger trg_alvys_loads_save_original_lbt
  before update on public.alvys_loads
  for each row execute function public.alvys_loads_save_original_lbt();
