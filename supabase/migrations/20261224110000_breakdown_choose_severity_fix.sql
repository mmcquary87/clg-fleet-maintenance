-- Fix (found by the recommendation tests): breakdown_choose's "open a work order" failed -- severity is the wo_severity
-- enum and the CASE produced text. Cast it. Body otherwise identical to 20261224100000.

create or replace function public.breakdown_choose(p_reco uuid, p_vendor uuid, p_create_work_order boolean default false, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r breakdown_recommendations%rowtype; v_who text; v_rank int; v_wo uuid; v_linked text := 'none';
begin
  if not public.shopdb_can_recommend() then raise exception 'Not allowed'; end if;
  select * into r from breakdown_recommendations where id = p_reco for update;
  if not found then raise exception 'Recommendation not found'; end if;
  if not exists (select 1 from vendors where id = p_vendor and status <> 'do_not_use') then raise exception 'That shop is marked do-not-use'; end if;
  v_who := coalesce((select nullif(btrim(full_name), '') from profiles where id = auth.uid()), 'unknown');
  select (e ->> 'rank')::int into v_rank from jsonb_array_elements(r.results) e where e ->> 'vendor_id' = p_vendor::text;
  v_wo := r.work_order_id;
  if v_wo is not null then
    update work_orders set vendor_id = p_vendor where id = v_wo and vendor_id is null;
    v_linked := case when found then 'vendor set on work order' else 'work order already had a vendor -- left as is' end;
  elsif p_create_work_order then
    insert into work_orders (unit_id, category, vendor_id, status, severity, complaint, date_opened, source, intake_source)
    values (r.unit_id, r.issue_category, p_vendor, 'Open', (case when r.truck_can_move then 'Urgent' else 'Unit down' end)::wo_severity,
            'Breakdown -- ' || r.issue_category || coalesce(' -- ' || nullif(btrim(p_note), ''), ''), current_date, 'manual', 'manual')
    returning id into v_wo;
    v_linked := 'work order opened';
  end if;
  update breakdown_recommendations set chosen_vendor_id = p_vendor, chosen_rank = v_rank, chosen_at = now(), chosen_by = v_who,
    outcome_note = coalesce(nullif(btrim(p_note), ''), outcome_note), work_order_id = v_wo
  where id = p_reco;
  update vendors set last_used_at = greatest(coalesce(last_used_at, current_date), current_date) where id = p_vendor;
  return jsonb_build_object('work_order_id', v_wo, 'rank', v_rank, 'work_order', v_linked);
end $$;
revoke all on function public.breakdown_choose(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.breakdown_choose(uuid, uuid, boolean, text) to authenticated;
