-- Driver Safety coverage banner: stop flagging temporary Penske/rental trucks.
--
-- samsara_coverage_issues' "unlinked_truck" check warned about every active truck without a Samsara
-- vehicle. CLG's own trucks all have 4-digit numbers; anything else (e.g. 522873, 585351, 34291) is a
-- temporary Penske/rental unit that is not in our Samsara account and is never logged for speeding or
-- other safety events, so the warning was noise. The check now only looks at 4-digit truck numbers.
-- Everything else in the view is unchanged from 20261123010000.
--
-- BACK OUT: re-run the view definition from 20261123010000_samsara_coverage_issues_view.sql.

create or replace view samsara_coverage_issues as
with unlinked as (
  select 'warning'::text as severity, 'unlinked_truck'::text as kind, u.number::text as subject,
    case when u.vin is null
      then 'No VIN on file, so it cannot be matched to its Samsara vehicle. Its speeding is not being tracked.'
      else 'VIN ' || u.vin || ' did not match a Samsara vehicle. Its speeding is not being tracked.'
    end as detail
  from units u
  where u.type = 'Truck' and u.is_active and u.samsara_vehicle_id is null
    -- Only CLG's own trucks have 4-digit numbers. Anything else is a temporary Penske/rental unit that is
    -- not in our Samsara account and is never logged for speeding or safety events (CLG, 2026-12-08).
    and u.number ~ '^[0-9]{4}$'
), stalled as (
  select 'critical'::text, 'sync_stalled'::text, 'Speeding sync'::text,
    'Last speeding sync was ' || round(extract(epoch from (now() - max(synced_at))) / 60) ||
      ' minutes ago. Scores may be missing recent events.'
  from driver_light_speeding_daily
  having max(synced_at) < now() - interval '60 minutes'
), unattributed as (
  select 'warning'::text, 'unattributed_speeding'::text, 'Unattributed speeding'::text,
    count(*) filter (where driver_id is null) || ' of ' || count(*) ||
      ' speeding events in the last 7 days have no driver (' ||
      round(100.0 * count(*) filter (where driver_id is null) / nullif(count(*), 0)) || '%).'
  from driver_speeding_intervals
  where start_time > now() - interval '7 days'
  having count(*) > 0 and count(*) filter (where driver_id is null)::numeric / count(*) > 0.10
), nodata as (
  select 'warning'::text, 'no_speeding_data'::text, d.name::text,
    round(f.distance_traveled_meters * 0.000621371) ||
      ' miles driven in the last 90 days but no speeding data at all. Check that the truck they drive is linked to Samsara.'
  from drivers d
  join driver_fuel_energy f on f.driver_id = d.id
  where d.is_active
    and f.distance_traveled_meters * 0.000621371 >= 1000
    and coalesce(d.samsara_driver_created_at, now() - interval '1 year') < now() - interval '14 days'
    and not exists (select 1 from driver_speeding_intervals s where s.driver_id = d.id and s.start_time > now() - interval '90 days')
    and not exists (select 1 from driver_light_speeding_daily l where l.driver_id = d.id and l.day > current_date - 90)
), all_issues as (
  select * from unlinked
  union all select * from stalled
  union all select * from unattributed
  union all select * from nodata
)
select severity, kind, subject, detail
from all_issues
where auth.role() = 'authenticated'
  and not exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'planning_agent');


revoke all on samsara_coverage_issues from anon;
grant select on samsara_coverage_issues to authenticated;
