-- One-time cleanup: "who did this" columns written before display names existed hold the
-- person's email. Now that every user has a name (Settings -> Users), replace those emails
-- with the person's full name so history reads the same as new records do.
-- Only exact (case-insensitive) matches to a real user's email are touched; users with no
-- name set are skipped. New writes already use the display name (lib/currentUserName.js).

with names as (
  select lower(u.email) as email, btrim(p.full_name) as full_name
  from public.profiles p
  join auth.users u on u.id = p.id
  where u.email is not null and btrim(coalesce(p.full_name, '')) <> ''
)
update public.work_orders t set approved_by = n.full_name
from names n where lower(t.approved_by) = n.email;

with names as (
  select lower(u.email) as email, btrim(p.full_name) as full_name
  from public.profiles p join auth.users u on u.id = p.id
  where u.email is not null and btrim(coalesce(p.full_name, '')) <> ''
)
update public.mid_trip_inspections t set filed_by = n.full_name
from names n where lower(t.filed_by) = n.email;

with names as (
  select lower(u.email) as email, btrim(p.full_name) as full_name
  from public.profiles p join auth.users u on u.id = p.id
  where u.email is not null and btrim(coalesce(p.full_name, '')) <> ''
)
update public.annual_inspections t set filed_by = n.full_name
from names n where lower(t.filed_by) = n.email;

with names as (
  select lower(u.email) as email, btrim(p.full_name) as full_name
  from public.profiles p join auth.users u on u.id = p.id
  where u.email is not null and btrim(coalesce(p.full_name, '')) <> ''
)
update public.driver_incidents t set issued_by = n.full_name
from names n where lower(t.issued_by) = n.email;

with names as (
  select lower(u.email) as email, btrim(p.full_name) as full_name
  from public.profiles p join auth.users u on u.id = p.id
  where u.email is not null and btrim(coalesce(p.full_name, '')) <> ''
)
update public.trip_notes t set created_by = n.full_name
from names n where lower(t.created_by) = n.email;
