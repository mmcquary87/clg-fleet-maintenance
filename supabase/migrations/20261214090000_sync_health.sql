-- SYSTEM HEALTH: know when an integration stops working.
-- Before: pg_cron fired net.http_post with pg_net's default 5 s timeout and never looked at the answer, so cron said "succeeded"
-- for every run; 41% of calls in a day had timed out before the function replied, and a broken Alvys/Samsara sync went unnoticed.
-- Now:
--   * every scheduled edge-function call goes through sync_track(job, request_id) with a 150 s timeout -> one row in sync_runs;
--   * sync_collect() (every 5 min) reads pg_net's answers into sync_runs: HTTP status, the function's own {error}, or "no answer";
--   * system_health() (admins) = per job: last success, last error, failures in 24 h, and ok / failing / stale against
--     sync_expectations.max_age (how old the last success may be);
--   * a job that is failing or stale opens one internal Next move (kind other, channel teams), so it shows in Dispatch -> Next moves
--     and posts to Teams once TEAMS_WEBHOOK_URL is set; it closes itself when the job recovers;
--   * housekeeping: cron history kept 14 days, sync_runs 30 days.
-- Read-only on business data. BACK OUT: restore each cron.job command from the copy kept in sync_expectations.original_command.

create table if not exists public.sync_runs (
  id           bigserial primary key,
  job          text not null,
  request_id   bigint,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  status_code  int,
  ok           boolean,
  error        text,
  summary      text
);
create index if not exists sync_runs_job_started on public.sync_runs (job, started_at desc);
create index if not exists sync_runs_open on public.sync_runs (request_id) where finished_at is null;
alter table public.sync_runs enable row level security;
drop policy if exists sync_runs_admin on public.sync_runs;
create policy sync_runs_admin on public.sync_runs for select using (public.is_admin_user());

create table if not exists public.sync_expectations (
  job              text primary key,
  label            text,
  max_age          interval not null,
  original_command text,
  alerts_on        boolean not null default true
);
alter table public.sync_expectations enable row level security;
drop policy if exists sync_expectations_admin on public.sync_expectations;
create policy sync_expectations_admin on public.sync_expectations for select using (public.is_admin_user());

-- jsonb from text, or null when the text isn't JSON (an HTML error page, a timeout message).
create or replace function public.try_jsonb(p text)
returns jsonb language plpgsql immutable set search_path = public as $$
begin return p::jsonb; exception when others then return null; end $$;

-- Called from cron commands: remembers which pg_net request belongs to which job.
create or replace function public.sync_track(p_job text, p_request_id bigint)
returns bigint language plpgsql security definer set search_path = public as $$
begin
  if p_request_id is not null then insert into public.sync_runs (job, request_id) values (p_job, p_request_id); end if;
  return p_request_id;
end $$;
revoke all on function public.sync_track(text, bigint) from public, anon, authenticated;

-- Wrapper jobs (run_*() functions) return the request id, {requested: id} or {skipped: ...}.
create or replace function public.sync_track_json(p_job text, p_result jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  perform public.sync_track(p_job, nullif(p_result->>'requested', '')::bigint);
  return p_result;
end $$;
revoke all on function public.sync_track_json(text, jsonb) from public, anon, authenticated;

-- 1. Expectations: how old the last success may get before the job counts as stale.
insert into public.sync_expectations (job, label, max_age, original_command)
select j.jobname,
       initcap(replace(regexp_replace(j.jobname, '-(every-.*|hourly|daily|weekly|6h)$', ''), '-', ' ')),
       case when j.schedule ~ '^\*/15 ' or j.schedule ~ '^[0-9,]+ \* \* \* \*$' and j.schedule ~ ',' then interval '1 hour'
            when j.schedule ~ '^\*/30 ' then interval '2 hours'
            when j.schedule ~ '^\S+ \*/6 ' then interval '13 hours'
            when j.schedule ~ '^\S+ \* \* \* \*$' then interval '3 hours'
            when j.schedule ~ '\* \* \*$' then interval '26 hours'
            when j.schedule ~ '\* \* 1-5$' then interval '4 days'
            else interval '8 days' end,
       j.command
from cron.job j
on conflict (job) do update set original_command = coalesce(public.sync_expectations.original_command, excluded.original_command);
update public.sync_expectations set max_age = interval '1 hour' where job = 'trailer-audit-sync';
update public.sync_expectations set max_age = interval '90 minutes' where job like 'alvys-sync-loads-%-every-30-min';
-- Weekly backfill chunks: informative only.
update public.sync_expectations set alerts_on = false, max_age = interval '8 days' where job like 'alvys-sync-loads-completed-chunk-%';

-- 2. Wrap every direct net.http_post cron job: sync_track(job, net.http_post(timeout 150 s, ...)).
do $$
declare r record; cmd text;
begin
  for r in select jobid, jobname, command from cron.job where command ~ 'net\.http_post' and command !~ 'sync_track' loop
    cmd := regexp_replace(r.command, ',\s*timeout_milliseconds\s*:=\s*\d+', '', 'g');
    cmd := regexp_replace(cmd, 'select\s+net\.http_post\(',
             format('select public.sync_track(%L, net.http_post(timeout_milliseconds := 150000, ', r.jobname), 'i');
    cmd := regexp_replace(cmd, '\)\s*(as\s+\w+\s*)?;?\s*$', '));');
    perform cron.alter_job(r.jobid, command := cmd);
  end loop;
end $$;

-- 3. Wrapper jobs that call run_*() functions.
do $$
declare r record;
begin
  for r in select jobid, jobname, command from cron.job where command ~ 'public\.run_(brain_morning_brief|empty_mile_audit|odometer_daily)\(\)' and command !~ 'sync_track' loop
    perform cron.alter_job(r.jobid, command := format('select public.sync_track_json(%L, %s);', r.jobname, substring(r.command from 'public\.run_\w+\(\)')));
  end loop;
  for r in select jobid, jobname, command from cron.job where command ~ 'public\.run_(next_moves|trailer_audit_sync)\(\)' and command !~ 'sync_track' loop
    perform cron.alter_job(r.jobid, command := format('select public.sync_track(%L, %s);', r.jobname, substring(r.command from 'public\.run_\w+\(\)')));
  end loop;
end $$;

-- run_next_moves / run_brain_morning_brief used pg_net's 5 s default; give them time to answer.
do $$
declare f text; d text;
begin
  foreach f in array array['public.run_next_moves()', 'public.run_brain_morning_brief()'] loop
    d := pg_get_functiondef(f::regprocedure);
    if d !~ 'timeout_milliseconds' then
      execute replace(d, 'body := ''{}''::jsonb)', 'body := ''{}''::jsonb, timeout_milliseconds := 150000)');
    end if;
  end loop;
end $$;

-- 4. Read pg_net's answers into sync_runs (pg_net keeps them ~6 h).
create or replace function public.sync_collect()
returns jsonb language plpgsql security definer set search_path = public as $$
declare n_done int; n_lost int; n_moves int := 0; r record;
begin
  with resp as (
    select s.id, h.status_code, h.timed_out, h.error_msg, h.content, h.created
    from public.sync_runs s join net._http_response h on h.id = s.request_id
    where s.finished_at is null
  )
  update public.sync_runs s set
    finished_at = coalesce(resp.created, now()),
    status_code = resp.status_code,
    ok = coalesce(resp.status_code between 200 and 299, false) and public.try_jsonb(resp.content)->>'error' is null,
    error = case when resp.status_code is null then coalesce(resp.error_msg, case when resp.timed_out then 'timed out' end, 'no response')
                 when resp.status_code not between 200 and 299 then 'HTTP ' || resp.status_code || ': ' || left(coalesce(resp.content, ''), 300)
                 when public.try_jsonb(resp.content)->>'error' is not null then left(public.try_jsonb(resp.content)->>'error', 300)
            end,
    summary = left(resp.content, 500)
  from resp where resp.id = s.id;
  get diagnostics n_done = row_count;

  -- pg_net dropped the answer (expired or worker restart): record it as unknown rather than leave it open forever.
  update public.sync_runs set finished_at = now(), ok = null, error = 'no answer recorded'
  where finished_at is null and started_at < now() - interval '30 minutes';
  get diagnostics n_lost = row_count;

  -- Alerts: one open internal Next move per unhealthy job; closed when it recovers.
  for r in select * from public.system_health_core() loop
    if r.alerts_on and r.health in ('failing', 'stale') then
      if not exists (select 1 from public.next_moves where dedupe_key = 'syshealth:' || r.job and status = 'open') then
        insert into public.next_moves (kind, title, why, audience, channel, subject, body, priority, source, dedupe_key)
        values ('other', 'System: ' || r.label || ' is ' || r.health,
                case when r.health = 'stale' then 'Last successful run: ' || coalesce(to_char(r.last_ok at time zone 'America/New_York', 'Mon DD HH12:MI AM'), 'never') || ' ET (expected within ' || r.max_age || ').'
                     else r.failures_24h || ' failed run(s) in 24 h.' end || coalesce(' Last error: ' || r.last_error, ''),
                'internal', 'teams', 'CLG OS system alert: ' || r.label,
                'The ' || r.label || ' job is ' || r.health || '. Settings -> System health has the details. Data from this source may be out of date until it recovers.',
                1, 'rule', 'syshealth:' || r.job);
        n_moves := n_moves + 1;
      end if;
    elsif r.health = 'ok' then
      update public.next_moves set status = 'done', closed_note = 'Recovered automatically', updated_at = now(), updated_by = 'system'
      where dedupe_key = 'syshealth:' || r.job and status = 'open';
    end if;
  end loop;

  delete from public.sync_runs where started_at < now() - interval '30 days';
  delete from cron.job_run_details where start_time < now() - interval '14 days';
  return jsonb_build_object('collected', n_done, 'lost', n_lost, 'alerts_opened', n_moves);
end $$;
revoke all on function public.sync_collect() from public, anon, authenticated;

-- 5. Health per job. Edge-function jobs are judged by sync_runs; pure-SQL jobs by cron's own run history.
create or replace function public.system_health_core()
returns table (job text, label text, schedule text, active boolean, alerts_on boolean, max_age interval, last_run timestamptz,
               last_ok timestamptz, last_error text, last_error_at timestamptz, runs_24h int, failures_24h int, health text)
language sql stable security definer set search_path = public as $$
  with j as (
    select c.jobname, c.schedule, c.active, c.command, coalesce(e.label, c.jobname) label, coalesce(e.max_age, interval '26 hours') max_age,
           coalesce(e.alerts_on, true) alerts_on, c.command ~ 'sync_track' tracked, c.jobid
    from cron.job c left join public.sync_expectations e on e.job = c.jobname
  ),
  s as (
    select j.jobname,
      max(r.started_at) last_run,
      max(r.finished_at) filter (where r.ok) last_ok,
      (array_agg(r.error order by r.started_at desc) filter (where r.ok = false))[1] last_error,
      max(r.started_at) filter (where r.ok = false) last_error_at,
      count(*) filter (where r.started_at > now() - interval '24 hours')::int runs_24h,
      count(*) filter (where r.started_at > now() - interval '24 hours' and r.ok = false)::int failures_24h,
      (array_agg(r.ok order by r.started_at desc) filter (where r.finished_at is not null and r.ok is not null))[1:3] last3
    from j left join public.sync_runs r on r.job = j.jobname and r.started_at > now() - interval '30 days'
    where j.tracked group by j.jobname
  ),
  c as (
    select j.jobname,
      max(d.start_time) last_run,
      max(d.end_time) filter (where d.status = 'succeeded') last_ok,
      (array_agg(left(d.return_message, 300) order by d.start_time desc) filter (where d.status = 'failed'))[1] last_error,
      max(d.start_time) filter (where d.status = 'failed') last_error_at,
      count(*) filter (where d.start_time > now() - interval '24 hours')::int runs_24h,
      count(*) filter (where d.start_time > now() - interval '24 hours' and d.status = 'failed')::int failures_24h,
      (array_agg(d.status = 'succeeded' order by d.start_time desc) filter (where d.status in ('succeeded', 'failed')))[1:3] last3
    from j left join cron.job_run_details d on d.jobid = j.jobid and d.start_time > now() - interval '14 days'
    where not j.tracked group by j.jobname
  ),
  m as (select * from s union all select * from c)
  select j.jobname, j.label, j.schedule, j.active, j.alerts_on, j.max_age, m.last_run, m.last_ok, m.last_error, m.last_error_at,
         coalesce(m.runs_24h, 0), coalesce(m.failures_24h, 0),
         case when not j.active then 'paused'
              when m.last3 is not null and array_length(m.last3, 1) >= 3 and not (true = any (m.last3)) then 'failing'
              when m.last_ok is null and m.last_run is null then 'waiting'
              when m.last_ok is null or m.last_ok < now() - j.max_age then
                   case when m.last_run is not null and m.last_run > now() - interval '45 minutes' and m.last_ok is null and m.failures_24h = 0 then 'waiting' else 'stale' end
              else 'ok' end
  from j left join m on m.jobname = j.jobname;
$$;
revoke all on function public.system_health_core() from public, anon, authenticated;

create or replace function public.system_health()
returns setof jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(h) from public.system_health_core() h where public.is_admin_user()
  order by case h.health when 'failing' then 0 when 'stale' then 1 when 'waiting' then 2 when 'paused' then 3 else 4 end, h.label;
$$;
revoke all on function public.system_health() from public, anon;
grant execute on function public.system_health() to authenticated;

create or replace function public.system_health_runs(p_job text)
returns setof public.sync_runs language sql stable security definer set search_path = public as $$
  select * from public.sync_runs where job = p_job and public.is_admin_user() order by started_at desc limit 20;
$$;
revoke all on function public.system_health_runs(text) from public, anon;
grant execute on function public.system_health_runs(text) to authenticated;

select cron.unschedule('sync-collect') where exists (select 1 from cron.job where jobname = 'sync-collect');
select cron.schedule('sync-collect', '*/5 * * * *', $cron$select public.sync_collect();$cron$);
insert into public.sync_expectations (job, label, max_age, alerts_on) values ('sync-collect', 'System health collector', interval '30 minutes', true)
on conflict (job) do nothing;
