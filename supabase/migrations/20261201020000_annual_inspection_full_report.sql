-- Annual (DOT) inspection: the full Annual Vehicle Inspection Report (2026-12-01)
--
-- CLG asked for the annual inspection to follow the standard 49 CFR Part 396 report: all 16
-- sections / every line of Appendix A marked OK / Needs repair / N/A with a repaired date, the
-- inspector qualification statement (396.19), vehicle identification and type, the motor
-- carrier block, and the certification wording. Stored alongside the existing summary result
-- so nothing already filed changes:
--   report_version = 1  the earlier 12-item summary checklist (annual_inspections.item_results)
--   report_version = 2  the full report (report_results + the header columns below)
-- report_results shape: { "1a": { "status": "ok" | "needs_repair" | "na", "repaired_date": "YYYY-MM-DD" | null }, ... }
-- (item keys in web/src/lib/annualReportItems.js). Purely additive.
--
-- BACK OUT: drop the added columns below (only after reverting the app change).
alter table annual_inspections
  add column if not exists report_version smallint not null default 1,
  add column if not exists report_results jsonb not null default '{}'::jsonb,
  add column if not exists report_number text,
  add column if not exists motor_carrier_name text,
  add column if not exists motor_carrier_address text,
  add column if not exists motor_carrier_city_state_zip text,
  add column if not exists inspector_qualified boolean not null default false,
  add column if not exists vehicle_id_type text,   -- 'lic_plate' | 'vin' | 'other'
  add column if not exists vehicle_id_value text,
  add column if not exists vehicle_type text,      -- 'tractor' | 'trailer' | 'truck' | 'bus' | 'other'
  add column if not exists vehicle_type_other text,
  add column if not exists inspection_location text,
  add column if not exists other_conditions text;   -- section 16: any other condition(s) which may prevent safe operation
