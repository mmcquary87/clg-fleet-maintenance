-- Accountability: the maintenance role (Debbie Rocha, Safety Manager) can log / edit / delete incidents, confirm or
-- dismiss speeding suggestions, and add / remove incident attachments -- same as admin and safety. All three now use
-- one rule, accountability_can_write().
create or replace function public.accountability_can_write() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'safety', 'maintenance'));
$$;

alter policy driver_incidents_write_admin_safety on public.driver_incidents
  using (public.accountability_can_write()) with check (public.accountability_can_write());
alter policy accountability_dismissed_suggestions_write_admin_safety on public.accountability_dismissed_suggestions
  using (public.accountability_can_write()) with check (public.accountability_can_write());
