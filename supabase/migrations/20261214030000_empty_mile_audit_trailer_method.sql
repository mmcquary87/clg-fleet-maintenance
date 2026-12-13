-- Empty-mile audit, part 3: (1) a TOTAL miles column (Alvys loaded + empty); (2) trucks with no ELD (Penske sub trucks) are audited by the
-- TRAILER they haul: the trailer's Samsara GPS track between pickup and delivery is compared with Alvys loaded miles for that leg.
-- Bobtail / empty-truck miles can't be seen from a trailer (it isn't moving), so for these trucks Alvys empty miles are shown but marked "can't verify".
-- Ratio band (trailer miles / Alvys loaded) is a Dispatch rule: starting values 0.85 - 1.5, NOT confirmed.
-- BACK OUT: alter table empty_mile_audit_lines drop column total_alvys, drop column method, drop column trailer_miles, drop column trailer_alvys_loaded, drop column trailer_legs;
--   delete from dispatch_rules where key like 'payroll_audit.trailer_ratio_%';
alter table public.empty_mile_audit_lines
  add column if not exists total_alvys numeric generated always as (alvys_loaded + alvys_empty) stored,
  add column if not exists method text not null default 'samsara_truck' check (method in ('samsara_truck', 'trailer_gps', 'none')),
  add column if not exists trailer_miles numeric,
  add column if not exists trailer_alvys_loaded numeric,
  add column if not exists trailer_legs int not null default 0;
insert into public.dispatch_rules (key, category, label, value_num, value_text, unit, note, confirmed, sort_order) values
  ('payroll_audit.trailer_ratio_low',  'constant', 'Empty-mile audit (no-ELD trucks): trailer miles / Alvys loaded, lowest normal',  0.85, null, 'ratio', 'Trucks without an ELD are checked by their trailer''s GPS. Starting value -- not yet confirmed.', false, 523),
  ('payroll_audit.trailer_ratio_high', 'constant', 'Empty-mile audit (no-ELD trucks): trailer miles / Alvys loaded, highest normal', 1.5,  null, 'ratio', 'Starting value -- not yet confirmed.', false, 524)
on conflict (key) do nothing;
