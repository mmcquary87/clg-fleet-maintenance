-- Chains builder (dispatch-build-chains): same-day utilization rules. A driver who delivers with real drive time left that day
-- must not wait 1-2 days for a reload; the next pickup has to start within planning.max_idle_hours, or the chain flags
-- "source a load". Only a driver nearly out of drive/shift time that day may wait for a next-day pickup (reset + max idle).
-- Starting values, not confirmed -- editable in Dispatch -> Rules.
insert into public.dispatch_rules (key, category, label, value_num, unit, note, confirmed, sort_order) values
  ('planning.max_idle_hours', 'constant', 'Max wait between empty and next pickup (driver with hours left today)', 6, 'hours',
   'Longer than this and the chain stops with "source a load" instead of waiting for a later reload. Starting value, not confirmed.', false, 60),
  ('planning.min_drive_hours_for_reload', 'constant', 'Drive or shift hours left today below which a next-day reload is OK', 3, 'hours',
   'Under this, the driver is treated as done for the day and may wait out the 10-hour reset for a next-day pickup. Starting value, not confirmed.', false, 61),
  ('planning.reset_hours', 'constant', 'Off-duty reset between days', 10, 'hours', 'FMCSA property-carrier 10-hour break.', true, 62),
  ('chain_weight_idle_per_hour', 'constant', 'Score per hour a truck waits before a pickup', -2, 'points/hr',
   'Keeps loads that start sooner ahead of ones that leave the truck sitting. Starting value, not confirmed.', false, 63)
on conflict (key) do nothing;
