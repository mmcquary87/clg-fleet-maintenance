-- Weekly coaching recap: ESCALATION (2026-12-31, Michael).
-- A driver is escalated when they have been on the recap (under 80) for coaching_escalate_weeks weeks in a row (3) and
-- their 60-day score has not improved by at least coaching_escalate_min_gain points (2) since the first of those weeks.
-- Each recap row also carries the driver's Accountability standing, computed the same way the Accountability page does:
-- incidents still inside their own rollover window -> active points and the highest coaching stage, plus the last
-- logged incident. The suggested next step is the next stage on the ladder (or "first formal coaching" with none).
-- Starting values -- not confirmed -- editable in scoring_parameters.
insert into public.scoring_parameters (name, value, description) values
  ('coaching_escalate_weeks', 3, 'Weekly coaching recap: escalate after this many weeks in a row on the list (starting value, not confirmed)'),
  ('coaching_escalate_min_gain', 2, 'Weekly coaching recap: score points a driver must gain over those weeks to avoid escalation (starting value, not confirmed)')
on conflict (name) do nothing;

create or replace function public.coaching_escalations(p_week date)
returns table (driver_id text, weeks_on_list int, score_now numeric, score_at_start numeric, change numeric,
               escalate boolean, reason text, acc_stage text, acc_active_points numeric, acc_last_incident date,
               acc_last_infraction text, next_step text)
language sql stable security definer set search_path = public as $$
  with p as (
    select coalesce(max(value) filter (where name = 'coaching_escalate_weeks'), 3)::int as wk,
           coalesce(max(value) filter (where name = 'coaching_escalate_min_gain'), 2) as gain
    from scoring_parameters
  ),
  stages as (
    select s.stage, s.ord from unnest(enum_range(null::accountability_coaching_stage)) with ordinality as s(stage, ord)
  ),
  cur as (select * from coaching_items where week_start = p_week),
  start_score as (
    -- the score in the first week of the current streak (or wk-1 weeks back, whichever is later)
    select c.driver_id, s.overall_score
    from cur c cross join p
    join lateral (select ci.overall_score from coaching_items ci
                  where ci.driver_id = c.driver_id and ci.week_start = p_week - 7 * (least(c.weeks_on_list, p.wk) - 1)) s on true
  ),
  acc as (
    select di.driver_id,
      round(sum(coalesce(di.points, 0)), 2) as active_points,
      (array_agg(di.coaching_stage::text order by st.ord desc))[1] as stage,
      max(st.ord) as stage_ord
    from driver_incident_detail di
    join stages st on st.stage = di.coaching_stage
    where di.event_date >= current_date - make_interval(days => coalesce(di.rollover_days, 60))
    group by di.driver_id
  ),
  last_inc as (
    select distinct on (di.driver_id) di.driver_id, di.event_date, di.infraction_name
    from driver_incident_detail di order by di.driver_id, di.event_date desc, di.created_at desc
  )
  select c.driver_id, c.weeks_on_list, c.overall_score, ss.overall_score,
    round(c.overall_score - ss.overall_score, 1),
    (c.weeks_on_list >= p.wk and ss.overall_score is not null and c.overall_score - ss.overall_score < p.gain),
    case when c.weeks_on_list >= p.wk and ss.overall_score is not null and c.overall_score - ss.overall_score < p.gain
         then format('%s weeks on the list, score %s from %s to %s', c.weeks_on_list,
                     case when c.overall_score < ss.overall_score then 'down' when c.overall_score = ss.overall_score then 'flat' else 'barely up' end,
                     ss.overall_score, c.overall_score) end,
    a.stage, a.active_points, li.event_date, li.infraction_name,
    case when a.stage is null then 'First formal coaching (log a First Infraction in Accountability)'
         when a.stage_ord >= (select max(ord) from stages) then 'At the last stage -- management review'
         else 'Next stage: ' || (select st.stage::text from stages st where st.ord = a.stage_ord + 1) end
  from cur c cross join p
  left join start_score ss on ss.driver_id = c.driver_id
  left join acc a on a.driver_id = c.driver_id
  left join last_inc li on li.driver_id = c.driver_id
  where public.coaching_can_view();
$$;
revoke all on function public.coaching_escalations(date) from public, anon;
grant execute on function public.coaching_escalations(date) to authenticated;
