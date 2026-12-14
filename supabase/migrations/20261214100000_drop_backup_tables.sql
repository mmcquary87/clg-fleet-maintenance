-- Cleanup (CIO review, Dec 14 2026): drop two one-time backup tables taken before earlier data fixes.
-- Neither is referenced by any view, function, foreign key or app code; audit_speeding_attribution_backup also had RLS on
-- with no policy (Supabase advisor INFO). The fixes they guarded (speeding attribution, Sept 15 work-order cleanup)
-- have been live for months. NOT reversible: the rows are gone once this runs.
drop table if exists public.audit_speeding_attribution_backup;
drop table if exists public.work_orders_backup_20260915;
