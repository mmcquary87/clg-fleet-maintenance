-- Dispatch Teams alerts (spec phase 1: "Teams webhook"). The dispatch-teams-alerts edge function reads
-- the dispatch views with the service role and posts to a Teams incoming webhook -- but ONLY once the
-- TEAMS_WEBHOOK_URL secret exists. With no secret it does nothing, so scheduling it now sends nothing.
--
-- 1. dispatch_can_view() now also admits the service role (the edge function). Signed-in users are
--    still limited to dispatcher / operations / admin / planning agent.
-- 2. dispatch_alert_log: what was sent, so a scorecard alert goes out once per load (not every hour).
-- 3. Hourly cron: the function itself decides whether this hour is an alert slot (Pressure at
--    6am / noon / 3pm Eastern, plus Fri 10am; scorecard alerts any hour, once per load).
--
-- BACK OUT: select cron.unschedule('dispatch-teams-alerts-hourly'); drop table dispatch_alert_log;
--           and restore dispatch_can_view() from 20261209010000.

create or replace function public.dispatch_can_view()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.role() = 'service_role'
    or (auth.role() = 'authenticated'
        and exists (select 1 from public.profiles p where p.id = auth.uid()
                    and p.role in ('dispatcher', 'operations', 'admin', 'planning_agent')));
$$;

create table if not exists public.dispatch_alert_log (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null,            -- 'pressure' | 'scorecard'
  subject_key text not null,            -- e.g. load number, or 'slot:2026-12-09T06'
  sent_at     timestamptz not null default now(),
  message     text
);
create unique index if not exists dispatch_alert_log_kind_subject_idx on public.dispatch_alert_log (kind, subject_key);

alter table public.dispatch_alert_log enable row level security;
drop policy if exists dispatch_alert_log_select on public.dispatch_alert_log;
create policy dispatch_alert_log_select on public.dispatch_alert_log for select using (public.dispatch_can_view());

select cron.unschedule('dispatch-teams-alerts-hourly')
where exists (select 1 from cron.job where jobname = 'dispatch-teams-alerts-hourly');

select cron.schedule(
  'dispatch-teams-alerts-hourly',
  '2 * * * *',
  $$
  select net.http_post(
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/dispatch-teams-alerts',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);
