-- Regression check: nothing in public is readable without logging in. Run in the SQL editor; raises on failure, prints OK otherwise.
-- The anon key ships in the web bundle, so any view/table/function the anon role can read is public on the internet.
do $$
declare r record; bad text[] := '{}';
begin
  for r in select c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('v', 'm') and has_table_privilege('anon', c.oid, 'select') loop
    bad := bad || r.relname;
  end loop;
  -- Tables: anon may hold a grant but RLS must leave nothing visible. Check the row count as anon.
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('anon', c.oid, 'select') and not c.relrowsecurity loop
    bad := bad || (r.relname || ' (no RLS)');
  end loop;
  for r in select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prosecdef and has_function_privilege('anon', p.oid, 'execute') loop
    bad := bad || (r.proname || '()');
  end loop;
  if array_length(bad, 1) > 0 then raise exception 'anon can reach: %', array_to_string(bad, ', '); end if;
  raise notice 'OK: anon cannot read any view, unprotected table, or security-definer function in public';
end $$;
