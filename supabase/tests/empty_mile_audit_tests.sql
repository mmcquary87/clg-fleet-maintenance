-- Empty-mile audit access assertions (SQL Editor; saves nothing). Needs at least one week already built (run "Rebuild this week" first).
do $$
declare michael constant uuid := 'ab45505f-2444-43b5-bd2c-c27ac4b7b454'; disp uuid; cnt int; lid uuid; threw boolean; st text;
begin
  select id into disp from profiles where role='dispatcher' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', michael, 'role','authenticated')::text, true); set local role authenticated;
  select count(*) into cnt from empty_mile_audit_lines; if cnt = 0 then raise exception 'FAILED admin sees no lines'; end if;
  select id into lid from empty_mile_audit_lines where flag limit 1;
  perform empty_mile_review(lid, 'adjusted', 'test note');
  select status into st from empty_mile_audit_lines where id = lid; if st <> 'adjusted' then raise exception 'FAILED review not saved'; end if;
  threw := false; begin update empty_mile_audit_lines set alvys_empty = 0 where id = lid; exception when others then threw := true; end;
  if not threw then raise exception 'FAILED direct update allowed'; end if;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', disp, 'role','authenticated')::text, true); set local role authenticated;
  select count(*) into cnt from empty_mile_audit_lines; if cnt <> 0 then raise exception 'FAILED dispatcher sees payroll lines'; end if;
  threw := false; begin perform empty_mile_review(lid, 'no_issue'); exception when others then threw := true; end;
  if not threw then raise exception 'FAILED dispatcher reviewed'; end if;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', michael, 'role','authenticated')::text, true); set local role authenticated;
  perform page_access_set(disp, 'payrollAudit', true);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', disp, 'role','authenticated')::text, true); set local role authenticated;
  select count(*) into cnt from empty_mile_audit_lines; if cnt = 0 then raise exception 'FAILED granted dispatcher sees no lines'; end if;
  reset role;
  raise exception 'EMPTY MILE TESTS PASSED';
end $$;
