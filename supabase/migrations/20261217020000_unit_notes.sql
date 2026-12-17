-- MAINTENANCE NOTES per unit (Fleet -> Units). Requested by Debbie (equipment): "under units can we have a maintenance comment,
-- like 3313 has a note in Alvys that says needs kill switch".
-- Two sources in one list:
--   * source 'alvys' -- the Notes on the Alvys truck/trailer record (Description, User, Time), pulled hourly by alvys-sync-unit-notes
--     (read-only copy; edited in Alvys, keyed by Alvys note id). Alvys' API returns these for trucks and trailers.
--   * source 'os'    -- notes typed in CLG OS by any signed-in user; the author (or an admin) can resolve or delete them.
-- Some Alvys screens show notes the API does not return (e.g. 3313's "needs kill switch" is not in its API Notes list) -- add
-- those in OS. Nothing here writes back to Alvys.

create table if not exists public.unit_notes (
  id             uuid primary key default gen_random_uuid(),
  unit_id        uuid not null references public.units(id) on delete cascade,
  source         text not null default 'os' check (source in ('os', 'alvys')),
  alvys_note_id  text unique,
  body           text not null check (length(trim(body)) > 0),
  author         text,
  noted_at       timestamptz not null default now(),
  resolved_at    timestamptz,
  resolved_by    text,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now()
);
create index if not exists unit_notes_unit on public.unit_notes (unit_id, noted_at desc);
alter table public.unit_notes enable row level security;

drop policy if exists unit_notes_read on public.unit_notes;
create policy unit_notes_read on public.unit_notes for select using (auth.role() = 'authenticated');
drop policy if exists unit_notes_insert on public.unit_notes;
create policy unit_notes_insert on public.unit_notes for insert
  with check (auth.role() = 'authenticated' and source = 'os' and alvys_note_id is null and created_by = auth.uid());
drop policy if exists unit_notes_update on public.unit_notes;
create policy unit_notes_update on public.unit_notes for update
  using (source = 'os' and (created_by = auth.uid() or public.is_admin_user()))
  with check (source = 'os' and alvys_note_id is null);
drop policy if exists unit_notes_delete on public.unit_notes;
create policy unit_notes_delete on public.unit_notes for delete
  using (source = 'os' and (created_by = auth.uid() or public.is_admin_user()));
revoke all on public.unit_notes from anon;

-- Hourly Alvys notes sync, tracked by System health like the other syncs.
select cron.unschedule('alvys-sync-unit-notes') where exists (select 1 from cron.job where jobname = 'alvys-sync-unit-notes');
select cron.schedule('alvys-sync-unit-notes', '33 * * * *', $cron$
  select public.sync_track('alvys-sync-unit-notes', net.http_post(timeout_milliseconds := 150000,
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/alvys-sync-unit-notes',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{}'::jsonb));
$cron$);
insert into public.sync_expectations (job, label, max_age, alerts_on) values ('alvys-sync-unit-notes', 'Alvys unit notes', interval '3 hours', true)
on conflict (job) do nothing;
