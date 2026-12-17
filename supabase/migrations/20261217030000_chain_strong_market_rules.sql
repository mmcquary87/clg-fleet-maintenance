-- Chains builder: market-aware "done for the day" cutoff. In a strong shipping market the planner keeps looking for freight
-- while the driver has at least planning.min_drive_hours_strong_market of drive and shift time left (instead of 3 h).
-- Strong = within planning.strong_market_radius_miles of a watched market short on trucks that day, or at least
-- planning.strong_market_min_loads open (unassigned) loads picking up within that radius in the next 24 h.
-- Starting values, not confirmed -- editable in Dispatch -> Rules.
insert into public.dispatch_rules (key, category, label, value_num, unit, note, confirmed, sort_order) values
  ('planning.min_drive_hours_strong_market', 'constant', 'Hours left today to keep sourcing freight in a strong market', 1, 'hours',
   'In a strong shipping market, a driver with at least this much drive and shift time left still gets freight looked for today. Starting value, not confirmed.', false, 64),
  ('planning.strong_market_radius_miles', 'constant', 'Strong-market radius around the empty point', 75, 'mi', 'Starting value, not confirmed.', false, 65),
  ('planning.strong_market_min_loads', 'constant', 'Open loads nearby (next 24 h) that make a strong market', 3, 'loads', 'Starting value, not confirmed.', false, 66)
on conflict (key) do nothing;
