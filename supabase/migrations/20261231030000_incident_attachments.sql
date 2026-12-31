-- Accountability: attach an email or a picture (or a PDF) to a logged incident (2026-12-31, Michael).
-- Files live in a private bucket `incident-attachments` (15 MB per file); rows in incident_attachments point at them.
-- Several infractions logged on one coaching call share one uploaded file: one row per incident, same storage_path; the
-- app removes the stored file only when the last row using it is deleted.
-- Access mirrors the incidents: anyone who can see the Accountability page can open attachments; the people who can log
-- / edit incidents (accountability_can_write: admin, safety -- the same roles as driver_incidents' write policy) can
-- add and remove them.

insert into storage.buckets (id, name, public, file_size_limit)
values ('incident-attachments', 'incident-attachments', false, 15728640)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create or replace function public.accountability_can_write() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'safety'));
$$;
grant execute on function public.accountability_can_write() to authenticated;

create table if not exists public.incident_attachments (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.driver_incidents(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  content_type text,
  size_bytes bigint,
  kind text not null default 'document' check (kind in ('email', 'photo', 'document')),
  note text,
  uploaded_by uuid default auth.uid(),
  uploaded_by_name text,
  created_at timestamptz not null default now()
);
create index if not exists incident_attachments_incident_idx on public.incident_attachments (incident_id);
create index if not exists incident_attachments_path_idx on public.incident_attachments (storage_path);
alter table public.incident_attachments enable row level security;
drop policy if exists incident_attachments_read on public.incident_attachments;
create policy incident_attachments_read on public.incident_attachments for select using (public.can_see_page('accountability'));
drop policy if exists incident_attachments_insert on public.incident_attachments;
create policy incident_attachments_insert on public.incident_attachments for insert with check (public.accountability_can_write());
drop policy if exists incident_attachments_delete on public.incident_attachments;
create policy incident_attachments_delete on public.incident_attachments for delete using (public.accountability_can_write());

drop policy if exists incident_attachments_obj_read on storage.objects;
create policy incident_attachments_obj_read on storage.objects for select
  using (bucket_id = 'incident-attachments' and public.can_see_page('accountability'));
drop policy if exists incident_attachments_obj_insert on storage.objects;
create policy incident_attachments_obj_insert on storage.objects for insert
  with check (bucket_id = 'incident-attachments' and public.accountability_can_write());
drop policy if exists incident_attachments_obj_delete on storage.objects;
create policy incident_attachments_obj_delete on storage.objects for delete
  using (bucket_id = 'incident-attachments' and public.accountability_can_write());
