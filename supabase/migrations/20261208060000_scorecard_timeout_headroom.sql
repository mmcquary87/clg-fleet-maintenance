-- Driver Safety scorecard: "canceling statement due to statement timeout".
--
-- driver_safety_scorecard_range() normally runs in ~2.5 s, but the speeding calculation sorts ~65,000
-- intervals (spilling to disk) and, when the database is busy or cold (e.g. alongside the scheduled
-- Alvys/Samsara syncs), it has taken ~9 s -- past the 8 s limit the API role (authenticated) runs under,
-- which blanked the scorecard screen with that error.
--
-- 1. Give the function enough memory to do the sort in RAM (faster, no disk spill).
-- 2. Raise the API role's statement timeout from 8 s to 20 s so a slow-but-fine run isn't cancelled.
--    (Supabase's documented way to change it; anon stays at 3 s. A truly runaway query is still cut off.)

alter function public.driver_safety_scorecard_range(timestamp with time zone, timestamp with time zone)
  set work_mem = '64MB';

alter role authenticated set statement_timeout = '20s';

notify pgrst, 'reload config';
