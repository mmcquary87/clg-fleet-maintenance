-- Add "Out of Service Violation" to the Accountability infraction catalog (2026-12-01).
--
-- CLG asked for it as a dropdown option on the Log incident form. It is manual-only (no
-- auto-detection pattern) and starts with PLACEHOLDER values so it can be logged without
-- changing any driver's score: counts_toward_score = false, points = 0. Severity Severe and a
-- $200 fine match the Severe tier. Its own violation family ("Out of Service") means it gets its
-- own step on the progressive ladder. Set the real points / fine / severity (and flip
-- counts_toward_score on) in Settings once CLG decides them; no migration is needed for that.
--
-- BACK OUT: delete from accountability_infractions where name = 'Out of Service Violation'
--           (only while no incident uses it; driver_incidents references infraction_id).
insert into accountability_infractions (name, violation_family, severity, points, fine_amount, rollover_days, counts_toward_score, active)
select 'Out of Service Violation', 'Out of Service', 'Severe', 0, 200, 60, false, true
where not exists (select 1 from accountability_infractions where name = 'Out of Service Violation');
