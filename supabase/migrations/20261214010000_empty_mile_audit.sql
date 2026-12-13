-- Weekly EMPTY-MILE audit for payroll (Fleet/Drivers -> Empty-mile audit). READ-ONLY on Alvys and Samsara; changes no pay.
--
-- One line per CLG truck per week (Mon 00:00 -> next Mon 00:00 Eastern; trips counted by DELIVERY date):
--   alvys_loaded / alvys_empty : trip LoadedMileage / EmptyMileage from Alvys (the miles drivers are paid on)
--   samsara_miles              : what the truck actually drove that week (Samsara fuel-energy report)
--   driven_empty (generated)   : samsara_miles - alvys_loaded  = empty miles actually driven
--   difference (generated)     : alvys_empty - driven_empty    = positive: paid for more empty miles than were driven;
--                                                              negative: drove more empty miles than were paid
--   drop_hooks                 : Drop / Hook / Drop&Hook stops that week (trailer swaps usually explain extra bobtail miles)
-- A line is flagged when |difference| >= payroll_audit.min_miles AND >= payroll_audit.min_pct % of the truck's Samsara miles.
-- Trucks whose Samsara miles are under payroll_audit.samsara_low_pct % of the Alvys miles are shown as "can't verify" (Samsara undercounts
-- trucks that aren't fully integrated), not flagged. Those three numbers are Dispatch rules: starting values, NOT confirmed.
-- Payroll marks each line reviewed / adjusted / no issue with a note. Filled by the empty-mile-audit edge function, Mondays 7 AM Eastern
-- for the week just ended, or on demand from the page.
--
-- BACK OUT: select cron.unschedule('empty-mile-audit'); drop function run_empty_mile_audit(), empty_mile_review(uuid,text,text); drop table empty_mile_audit_lines;
--   delete from dispatch_rules where key like 'payroll_audit.%'; restore page_default_allowed / my_pages / page_access_for_user from 20261213020000.

insert into public.dispatch_rules (key, category, label, value_num, value_text, unit, note, confirmed, sort_order) values
  ('payroll_audit.min_miles',        'constant', 'Empty-mile audit: flag when the difference is at least', 75, null, 'miles', 'Starting value -- not yet confirmed.', false, 520),
  ('payroll_audit.min_pct',          'constant', 'Empty-mile audit: and at least this % of Samsara miles', 10, null, '%', 'Starting value -- not yet confirmed.', false, 521),
  ('payroll_audit.samsara_low_pct',  'constant', 'Empty-mile audit: Samsara below this % of Alvys miles = cannot verify', 50, null, '%', 'Samsara undercounts trucks that are not fully integrated. Starting value -- not yet confirmed.', false, 522)
on conflict (key) do nothing;

create table if not exists public.empty_mile_audit_lines (
  id                uuid primary key default gen_random_uuid(),
  week_start        date not null,
  truck_alvys_id    text not null,
  unit_number       text,
  driver_names      text,
  driver_count      int not null default 0,
  trips             int not null default 0,
  trips_missing_miles int not null default 0,
  alvys_loaded      numeric not null default 0,
  alvys_empty       numeric not null default 0,
  samsara_miles     numeric,
  driven_empty      numeric generated always as (samsara_miles - alvys_loaded) stored,
  difference        numeric generated always as (alvys_empty - (samsara_miles - alvys_loaded)) stored,
  drop_hooks        int not null default 0,
  flag              boolean not null default false,
  reasons           text[] not null default '{}',
  status            text not null default 'open' check (status in ('open', 'reviewed', 'adjusted', 'no_issue')),
  note              text,
  reviewed_by       text,
  reviewed_at       timestamptz,
  generated_at      timestamptz not null default now(),
  unique (week_start, truck_alvys_id)
);
create index if not exists emal_week_idx on public.empty_mile_audit_lines (week_start desc, flag desc);

alter table public.empty_mile_audit_lines enable row level security;
drop policy if exists emal_select on public.empty_mile_audit_lines;
create policy emal_select on public.empty_mile_audit_lines for select using (public.can_see_page('payrollAudit'));
revoke all on public.empty_mile_audit_lines from anon;
revoke insert, update, delete on public.empty_mile_audit_lines from authenticated;
grant select on public.empty_mile_audit_lines to authenticated;

create or replace function public.empty_mile_review(p_id uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() <> 'authenticated' or not public.can_see_page('payrollAudit') then raise exception 'Not allowed'; end if;
  if p_status not in ('open', 'reviewed', 'adjusted', 'no_issue') then raise exception 'Bad status'; end if;
  update public.empty_mile_audit_lines set status = p_status, note = coalesce(nullif(btrim(p_note), ''), note),
    reviewed_by = case when p_status = 'open' then null else public.actor_name() end,
    reviewed_at = case when p_status = 'open' then null else now() end
  where id = p_id;
end;
$$;
revoke all on function public.empty_mile_review(uuid, text, text) from public, anon;
grant execute on function public.empty_mile_review(uuid, text, text) to authenticated;

-- New page key: payrollAudit (default: admin and finance). Added to the page-access functions.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.page_default_allowed(text,text,boolean)'::regprocedure);
  if d not like '%payrollAudit%' then
    d := replace(d, '    when p_key = ''recruiting'' then p_role = ''recruiter''', '    when p_key = ''recruiting'' then p_role = ''recruiter''
    when p_key = ''payrollAudit'' then p_role = ''finance''');
    execute d;
  end if;
  d := pg_get_functiondef('public.my_pages()'::regprocedure);
  if d not like '%payrollAudit%' then execute replace(d, '''mechanic'',''recruiting'']', '''mechanic'',''recruiting'',''payrollAudit'']'); end if;
  d := pg_get_functiondef('public.page_access_for_user(uuid)'::regprocedure);
  if d not like '%payrollAudit%' then execute replace(d, '''mechanic'',''recruiting'']', '''mechanic'',''recruiting'',''payrollAudit'']'); end if;
end $$;

create or replace function public.run_empty_mile_audit()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare et timestamp := now() at time zone 'America/New_York'; rid bigint;
begin
  if extract(dow from et) <> 1 or extract(hour from et) <> 7 then return jsonb_build_object('skipped', 'not Monday 7 AM Eastern'); end if;
  select net.http_post(
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/empty-mile-audit',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{}'::jsonb, timeout_milliseconds := 120000) into rid;
  return jsonb_build_object('requested', rid);
end;
$$;
revoke all on function public.run_empty_mile_audit() from public, anon, authenticated;
grant execute on function public.run_empty_mile_audit() to service_role;

select cron.unschedule('empty-mile-audit') where exists (select 1 from cron.job where jobname = 'empty-mile-audit');
select cron.schedule('empty-mile-audit', '0 11,12 * * 1', $cron$select public.run_empty_mile_audit();$cron$);
