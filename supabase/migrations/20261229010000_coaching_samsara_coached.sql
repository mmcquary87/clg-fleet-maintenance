-- Weekly coaching recap <- Samsara coaching (2026-12-29, Michael).
-- Per BEHAVIOR, not per driver: for each Safety Inbox behavior on a driver's recap row (category 'Safety events', e.g.
-- Following Distance, Harsh Brake), how many of the events behind it are marked COACHED in Samsara's Safety Inbox.
-- Same events as the recap counted: that driver + that label, not dismissed, inside the recap's 60-day window (ending
-- when the row was generated). Live: driver_safety_events.coaching_state syncs from Samsara every 15 minutes.
-- Nothing else is marked: speeding / HOS / missing DVIR / logged infractions and the driver's own status are left to
-- the person, so a coaching session is never counted twice.
create or replace function public.coaching_samsara_coached(p_week date)
returns table (driver_id text, behavior text, total_events bigint, coached_events bigint, needs_coaching bigint,
               last_coached_event timestamptz)
language sql stable security definer set search_path = public as $$
  select ci.driver_id, (l ->> 'name')::text,
    count(distinct dse.id),
    count(distinct dse.id) filter (where dse.coaching_state = 'coached'),
    count(distinct dse.id) filter (where dse.coaching_state in ('needsCoaching', 'needsReview')),
    max(dse.event_time) filter (where dse.coaching_state = 'coached')
  from coaching_items ci
  join driver_safety_events dse on dse.driver_id = ci.driver_id
    and dse.event_time >= ci.created_at - interval '60 days' and dse.event_time <= ci.created_at
    and lower(coalesce(dse.coaching_state, '')) <> 'dismissed'
  cross join lateral jsonb_array_elements(dse.behavior_labels) l
  where public.coaching_can_view() and ci.week_start = p_week
    and exists (select 1 from jsonb_array_elements(ci.focus) f
                where f ->> 'category' = 'Safety events' and f ->> 'behavior' = l ->> 'name')
  group by ci.driver_id, (l ->> 'name');
$$;
revoke all on function public.coaching_samsara_coached(date) from public, anon;
grant execute on function public.coaching_samsara_coached(date) to authenticated;
