-- Page access assertions (run in the SQL Editor; saves nothing -- ends with an exception).
-- Passing run ends with "PAGE ACCESS TESTS PASSED (...)". Note: insurance_filings may be empty, in which case the
-- insurance check only proves the policy doesn't error; the dispatch and coaching checks prove real blocking.
do $$
declare michael constant uuid := 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'; r record; n int := 0; bad text := ''; disp uuid; cnt int; threw boolean; before_cnt int; ins_before int;
begin
  for r in select id, role::text role from profiles loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.id, 'role','authenticated')::text, true);
    set local role authenticated;
    if public.can_see_page('dispatch') <> (r.role in ('admin','dispatcher','operations','planning_agent')) then bad := bad || ' dispatch:' || r.role; end if;
    if public.can_see_page('coaching') <> (r.role in ('admin','dispatcher','safety')) then bad := bad || ' coaching:' || r.role; end if;
    reset role; n := n + 1;
  end loop;
  if bad <> '' then raise exception 'FAILED defaults differ:%', bad; end if;
  select id into disp from profiles where role='dispatcher' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', disp, 'role','authenticated')::text, true);
  set local role authenticated;
  select count(*) into before_cnt from coaching_items; select count(*) into ins_before from insurance_filings;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', michael, 'role','authenticated')::text, true);
  set local role authenticated;
  perform page_access_set(disp, 'coaching', false); perform page_access_set(disp, 'insurance', false); perform page_access_set(disp, 'dispatch', false);
  threw := false; begin perform page_access_set(michael, 'board', false); exception when others then threw := true; end;
  if not threw then raise exception 'FAILED admin changed own access'; end if;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', disp, 'role','authenticated')::text, true);
  set local role authenticated;
  select count(*) into cnt from coaching_items; if cnt <> 0 then raise exception 'FAILED coaching rows still visible'; end if;
  select count(*) into cnt from insurance_filings; if cnt <> 0 then raise exception 'FAILED insurance rows still visible'; end if;
  if public.dispatch_can_view() then raise exception 'FAILED dispatch gate still open'; end if;
  if (select count(*) from next_moves) <> 0 then raise exception 'FAILED next_moves visible without dispatch'; end if;
  if public.my_pages() ->> 'board' <> 'true' then raise exception 'FAILED board should stay on'; end if;
  threw := false; begin perform page_access_set(disp, 'coaching', true); exception when others then threw := true; end;
  if not threw then raise exception 'FAILED non-admin changed access'; end if;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', michael, 'role','authenticated')::text, true);
  set local role authenticated;
  perform page_access_set(disp, 'coaching', true);
  if (select count(*) from page_access_overrides where user_id = disp and page_key='coaching') <> 0 then raise exception 'FAILED override not cleared'; end if;
  reset role;
  raise exception 'PAGE ACCESS TESTS PASSED (% users checked)', n;
end $$;
