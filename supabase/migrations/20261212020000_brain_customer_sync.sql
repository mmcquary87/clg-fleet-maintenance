-- Company Brain: pick up new customers. CapLog is bringing customers into Alvys, so names appear over time. New names are
-- added to brain_customers switched OFF (the owner chooses what shows). Runs ahead of the 6:30 AM brief and from the
-- "Refresh customer list" button in Settings (owner only).
-- BACK OUT: drop function brain_sync_customers(), brain_sync_customers_core(); restore run_brain_morning_brief() from 20261212010000.

create or replace function public.brain_sync_customers_core()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  insert into public.brain_customers (customer_id, entity, display_name, on_dashboard, is_top, sort_order)
  select lower(s.name), public.brain_entity_of(s.name), s.name, false, false,
         (select coalesce(max(sort_order), 0) from public.brain_customers) + row_number() over (order by s.name)
  from (select distinct btrim(customer_name) as name from public.alvys_loads
        where customer_name is not null and btrim(customer_name) <> '' and scheduled_pickup_at >= now() - interval '365 days') s
  where not public.brain_is_excluded(s.name, null)
  on conflict (customer_id, entity) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.brain_sync_customers_core() from public, anon, authenticated;

create or replace function public.brain_sync_customers()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  if not public.brain_is_owner() then raise exception 'Only the owner can refresh the customer list'; end if;
  n := public.brain_sync_customers_core();
  perform public.brain_audit('customers_synced', jsonb_build_object('added', n));
  return n;
end;
$$;
revoke all on function public.brain_sync_customers() from public, anon;
grant execute on function public.brain_sync_customers() to authenticated;

create or replace function public.run_brain_morning_brief()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare et timestamp := now() at time zone 'America/New_York'; rid bigint;
begin
  if extract(dow from et) in (0, 6) or extract(hour from et) <> 6 then
    return jsonb_build_object('skipped', 'not a weekday 6:30 AM Eastern');
  end if;
  perform public.brain_sync_customers_core();
  select net.http_post(
    url := 'https://fxveuksdxjovgsxrevpa.supabase.co/functions/v1/brain-morning-brief',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key' limit 1)),
    body := '{}'::jsonb) into rid;
  return jsonb_build_object('requested', rid);
end;
$$;
revoke all on function public.run_brain_morning_brief() from public, anon, authenticated;
grant execute on function public.run_brain_morning_brief() to service_role;
