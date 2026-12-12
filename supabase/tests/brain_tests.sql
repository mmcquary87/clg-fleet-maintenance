-- Company Brain assertions. Run in the Supabase SQL Editor: everything happens inside one DO block that ends by raising
-- an exception, so NOTHING is saved. A passing run ends with the error "BRAIN TESTS PASSED (n checks)". Any failure
-- raises "FAILED: <name>" instead.
do $$
declare
  michael constant uuid := 'ab45505f-2444-43b5-bd2c-c27ac4b7b454';
  other uuid; r jsonb; n int := 0; cnt int; threw boolean;

begin
  select id into other from public.profiles where id <> michael and role = 'dispatcher' limit 1;
  if other is null then raise exception 'FAILED: setup needs a dispatcher profile'; end if;

  -- 1. A user with no brain_access gets nothing.
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  set local role authenticated;
  r := public.brain_dispatch_fleet();      if r ->> 'error' <> 'no_access' then raise exception 'FAILED: no-access user read dispatch panel'; end if; n := n + 1;
  r := public.brain_brokerage();           if r ->> 'error' <> 'no_access' then raise exception 'FAILED: no-access user read brokerage panel'; end if; n := n + 1;
  r := public.brain_header();              if r ->> 'error' <> 'no_access' then raise exception 'FAILED: no-access user read header'; end if; n := n + 1;
  r := public.brain_latest_brief();        if r ->> 'error' <> 'no_access' then raise exception 'FAILED: no-access user read brief'; end if; n := n + 1;
  select count(*) into cnt from public.brain_access;     if cnt <> 0 then raise exception 'FAILED: no-access user can see brain_access rows'; end if; n := n + 1;
  select count(*) into cnt from public.brain_customers;  if cnt <> 0 then raise exception 'FAILED: no-access user can see brain_customers'; end if; n := n + 1;
  select count(*) into cnt from public.brain_briefs;     if cnt <> 0 then raise exception 'FAILED: no-access user can see brain_briefs'; end if; n := n + 1;
  select count(*) into cnt from public.agents;           if cnt <> 0 then raise exception 'FAILED: no-access user can see agents'; end if; n := n + 1;
  if public.brain_my_access() ->> 'page' <> 'false' then raise exception 'FAILED: no-access user has page'; end if; n := n + 1;

  -- 2. A non-owner cannot change anything (all writes go through owner-only functions; direct writes are revoked).
  threw := false; begin perform public.brain_set_access(other, 'page', true); exception when others then threw := true; end;
  if not threw then raise exception 'FAILED: non-owner changed access'; end if; n := n + 1;
  threw := false; begin perform public.brain_set_exclusion('driver', 'X'); exception when others then threw := true; end;
  if not threw then raise exception 'FAILED: non-owner added an exclusion'; end if; n := n + 1;
  threw := false; begin insert into public.brain_access (user_id, panel_key, can_view) values (other, 'page', true); exception when others then threw := true; end;
  if not threw then raise exception 'FAILED: direct insert into brain_access allowed'; end if; n := n + 1;
  threw := false; begin update public.brain_customers set on_dashboard = true; exception when others then threw := true; end;
  if not threw then raise exception 'FAILED: direct update of brain_customers allowed'; end if; n := n + 1;
  threw := false; begin delete from public.brain_audit_log; exception when others then threw := true; end;
  if not threw then raise exception 'FAILED: audit log deletable'; end if; n := n + 1;

  -- 3. Owner: can read, can change, and every change is audited. Ownership cannot be granted through the function.
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', michael, 'role', 'authenticated')::text, true);
  set local role authenticated;
  if public.brain_my_access() ->> 'is_owner' <> 'true' then raise exception 'FAILED: owner not recognised'; end if; n := n + 1;
  select count(*) into cnt from public.brain_audit_log;
  perform public.brain_set_access(other, 'page', true);
  perform public.brain_set_access(other, 'dispatch_fleet', true);
  if (select count(*) from public.brain_audit_log) <> cnt + 2 then raise exception 'FAILED: owner changes not audited'; end if; n := n + 1;
  threw := false; begin perform public.brain_set_access(other, 'owner', true); exception when others then threw := true; end;
  if not threw then raise exception 'FAILED: owner role granted through brain_set_access'; end if; n := n + 1;

  -- 4. A user with page + dispatch_fleet sees ONLY that panel (not brokerage, not customers).
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  set local role authenticated;
  r := public.brain_dispatch_fleet();  if r ? 'error' then raise exception 'FAILED: granted user cannot read dispatch panel'; end if; n := n + 1;
  r := public.brain_brokerage();       if r ->> 'error' <> 'no_access' then raise exception 'FAILED: user without brokerage panel read it'; end if; n := n + 1;
  select count(*) into cnt from public.brain_customers; if cnt <> 0 then raise exception 'FAILED: user without customers panel read customers'; end if; n := n + 1;
  select count(*) into cnt from public.brain_briefs;    if cnt <> 0 then raise exception 'FAILED: non-owner read raw briefs'; end if; n := n + 1;

  -- 5. Governance rules.
  reset role;
  if not public.brain_is_excluded('Silver Moon Transportation', null) then raise exception 'FAILED: Silver Moon customer not excluded'; end if; n := n + 1;
  if not public.brain_is_excluded(null, 'Silver Moon') then raise exception 'FAILED: Silver Moon driver not excluded'; end if; n := n + 1;
  if not public.brain_is_excluded('ABC Supply-Test', null) then raise exception 'FAILED: test customer not excluded'; end if; n := n + 1;
  if public.brain_is_excluded('Conagra', 'Roy Roberson III') then raise exception 'FAILED: normal customer/driver excluded'; end if; n := n + 1;
  if public.brain_entity_of('Indiana Sugars') <> 'capital_logistics_group' then raise exception 'FAILED: Indiana Sugars not labelled CapLog'; end if; n := n + 1;
  if public.brain_entity_of('Conagra') <> 'clg_transportation' then raise exception 'FAILED: Conagra not labelled CLG'; end if; n := n + 1;
  select count(*) into cnt from public.brain_customers where display_name ilike '%silver moon%' or display_name ~* '(^|[^a-z])test([^a-z]|$)';
  if cnt <> 0 then raise exception 'FAILED: excluded names present in brain_customers'; end if; n := n + 1;
  select count(*) into cnt from public.brain_customers where on_dashboard and not is_top; -- seeded: top 10 are both
  if cnt <> 0 then raise exception 'FAILED: seeded dashboard customers not all Top'; end if; n := n + 1;

  -- 6. Future-dated loads never count: a CapLog load picked up tomorrow is not in the brokerage window.
  perform set_config('request.jwt.claims', json_build_object('sub', michael, 'role', 'authenticated')::text, true);
  set local role authenticated;
  r := public.brain_brokerage();
  if r ->> 'margin_state' <> 'pending' then raise exception 'FAILED: margin not Pending'; end if; n := n + 1;
  if exists (select 1 from jsonb_array_elements(r -> 'uncovered') u
             where (u ->> 'pickup_at')::timestamptz >= (((now() at time zone 'America/New_York')::date + 1)::timestamp at time zone 'America/New_York'))
    then raise exception 'FAILED: future-dated load in uncovered list'; end if; n := n + 1;
  if r ->> 'entity' <> 'capital_logistics_group' or public.brain_dispatch_fleet() ->> 'entity' <> 'clg_transportation'
    then raise exception 'FAILED: panels not labelled with their entity'; end if; n := n + 1;

  reset role;
  raise exception 'BRAIN TESTS PASSED (% checks)', n;
end $$;
