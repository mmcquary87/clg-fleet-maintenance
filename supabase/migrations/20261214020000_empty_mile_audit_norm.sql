-- Empty-mile audit, part 2: compare against the FLEET NORM, not a straight 1:1.
-- Alvys miles are routed (PCMiler) and actual driving runs above them, so every truck shows more Samsara miles than Alvys miles.
-- norm_factor = the week's median (Samsara miles / Alvys miles) across trucks with enough data; excess_vs_norm = Samsara miles -
-- (Alvys loaded + empty) x norm_factor. A line is flagged on excess_vs_norm (positive: drove more than the norm explains; negative:
-- paid for more than the norm explains). The raw driven_empty / difference columns stay for payroll to read.
-- Loaded miles are prorated over the days each trip spans (so a trip delivered Monday doesn't count its Friday miles in the wrong week).
-- BACK OUT: alter table empty_mile_audit_lines drop column norm_factor, drop column excess_vs_norm;
alter table public.empty_mile_audit_lines add column if not exists norm_factor numeric, add column if not exists excess_vs_norm numeric;
