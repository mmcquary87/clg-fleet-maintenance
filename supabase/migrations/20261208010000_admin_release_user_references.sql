-- Support for deleting a user (Settings -> Users -> Remove).
--
-- auth.users rows can't be deleted while other tables still point at them with a
-- NO ACTION foreign key. Every such column is nullable and only records "who did
-- this", so before deleting a user we clear those pointers. The records themselves
-- (documents, check-ins, leads, tasks, ...) are kept; they just lose the owner/author.
-- Called only by the delete-user edge function (service role). If a new table gets a
-- FK to profiles/auth.users, add it here.

create or replace function public.admin_release_user_references(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.unit_documents          set uploaded_by = null where uploaded_by = p_user;
  update public.unit_checkins           set logged_by   = null where logged_by   = p_user;
  update public.work_order_documents    set uploaded_by = null where uploaded_by = p_user;
  update public.leads                   set owner_id    = null where owner_id    = p_user;
  update public.accounts                set owner_id    = null where owner_id    = p_user;
  update public.contacts                set owner_id    = null where owner_id    = p_user;
  update public.campaigns               set owner_id    = null where owner_id    = p_user;
  update public.onboarding_cases        set owner_id    = null where owner_id    = p_user;
  update public.onboarding_case_steps   set assigned_to = null where assigned_to = p_user;
  update public.tasks                   set owner_id    = null where owner_id    = p_user;
  update public.planning_recommendations set reviewed_by = null where reviewed_by = p_user;
end;
$$;

revoke all on function public.admin_release_user_references(uuid) from public, anon, authenticated;
grant execute on function public.admin_release_user_references(uuid) to service_role;
