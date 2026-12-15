-- VENDOR SPEND (Vendors page + vendor detail) and duplicate-vendor cleanup.
-- * vendor_spend_summary(start, end): per vendor, closed non-voided work orders whose date_closed falls in the range (the invoice
--   date), their total cost, last invoice date, plus open jobs right now. One row with vendor_id NULL = spend with no vendor on file.
--   Computed in the database so the page isn't capped by the API's 1,000-row limit. Runs with the caller's rights (work_orders RLS).
-- * vendor_name_key(name): loose match key (case, punctuation, spacing, Inc/LLC/Services/Truck/Tire/Fleet/Center ignored) used to
--   SUGGEST duplicates -- e.g. "River City Truck Center" / "River City", "loves" / "Love's" / "loves   ". Suggestions only.
-- * vendor_merge(keep, merge[]): admins only. Moves every work order from the merged vendors onto the kept one, fills the kept
--   vendor's blank contact fields from the merged ones, then deletes the merged vendor rows. Not reversible.

create or replace function public.vendor_spend_summary(p_start date default null, p_end date default null)
returns table (vendor_id uuid, jobs int, spend numeric, last_closed date, open_jobs int)
language sql stable set search_path = public as $$
  select vendor_id, sum(jobs)::int, sum(spend), max(last_closed), sum(open_jobs)::int
  from (
    select w.vendor_id, 1 jobs, coalesce(w.cost, 0) spend, w.date_closed last_closed, 0 open_jobs
    from work_orders w
    where not w.voided and w.status = 'Closed'
      and (p_start is null or w.date_closed >= p_start) and (p_end is null or w.date_closed <= p_end)
    union all
    select w.vendor_id, 0, 0, null, 1 from work_orders w where not w.voided and w.status <> 'Closed'
  ) x
  group by vendor_id;
$$;
grant execute on function public.vendor_spend_summary(date, date) to authenticated;
revoke execute on function public.vendor_spend_summary(date, date) from anon;

create or replace function public.vendor_name_key(p_name text)
returns text language sql immutable set search_path = public as $$
  select regexp_replace(
           regexp_replace(lower(coalesce(p_name, '')),
             '\m(inc|llc|co|corp|company|services?|the|of|and|truck|trucks|center|centre|fleet|repair|tire|tires)\M', '', 'g'),
           '[^a-z0-9]', '', 'g');
$$;

create or replace function public.vendor_duplicate_groups()
returns table (match_key text, vendors jsonb)
language sql stable set search_path = public as $$
  with v as (
    select v.id, v.name, public.vendor_name_key(v.name) k,
           (select count(*) from work_orders w where w.vendor_id = v.id and not w.voided) wos,
           (select coalesce(sum(w.cost), 0) from work_orders w where w.vendor_id = v.id and not w.voided and w.status = 'Closed') spend
    from vendors v
  )
  select k, jsonb_agg(jsonb_build_object('id', id, 'name', name, 'work_orders', wos, 'spend', spend) order by wos desc, name)
  from v where length(k) >= 2 group by k having count(*) > 1
  order by sum(spend) desc;
$$;
grant execute on function public.vendor_duplicate_groups() to authenticated;
revoke execute on function public.vendor_duplicate_groups() from anon;

create or replace function public.vendor_merge(p_keep uuid, p_merge uuid[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare moved int; removed int; m record;
begin
  if not public.is_admin_user() then raise exception 'Only an admin can merge vendors'; end if;
  if p_keep is null or p_merge is null or array_length(p_merge, 1) is null then raise exception 'Pick a vendor to keep and at least one to merge into it'; end if;
  if p_keep = any (p_merge) then raise exception 'The vendor you keep cannot also be merged away'; end if;
  if not exists (select 1 from vendors where id = p_keep) then raise exception 'Vendor to keep not found'; end if;

  -- Keep any contact detail the kept vendor is missing.
  for m in select * from vendors where id = any (p_merge) order by created_at loop
    update vendors k set
      specialty_category = coalesce(k.specialty_category, m.specialty_category),
      contact = coalesce(k.contact, m.contact), contact_name = coalesce(k.contact_name, m.contact_name),
      contact_email = coalesce(k.contact_email, m.contact_email), phone = coalesce(k.phone, m.phone),
      address = coalesce(k.address, m.address), intacct_vendor_id = coalesce(k.intacct_vendor_id, m.intacct_vendor_id),
      notes = case when m.notes is null then k.notes when k.notes is null then m.notes else k.notes || E'\n' || m.notes end
    where k.id = p_keep;
  end loop;

  update work_orders set vendor_id = p_keep where vendor_id = any (p_merge);
  get diagnostics moved = row_count;
  delete from vendors where id = any (p_merge);
  get diagnostics removed = row_count;
  return jsonb_build_object('work_orders_moved', moved, 'vendors_removed', removed);
end $$;
revoke all on function public.vendor_merge(uuid, uuid[]) from public, anon;
grant execute on function public.vendor_merge(uuid, uuid[]) to authenticated;
