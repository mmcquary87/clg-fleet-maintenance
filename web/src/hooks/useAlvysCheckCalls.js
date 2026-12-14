import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Powers the Check Calls sub-tab: every currently-active trip
// (driver_active_trips, kept fresh by alvys-sync-active-trips) plus the
// real check-call history alvys-sync-check-calls has pulled for each one.
// Read-only -- there is no write path here, matching CLG's own spec
// (CLG OS reads check calls, it never logs them into Alvys).
export function useAlvysCheckCalls() {
  const [activeTrips, setActiveTrips] = useState([]);
  const [checkCalls, setCheckCalls] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    // Trips first, then only THEIR check calls. Fetching the whole alvys_check_calls table hit the API's
    // 1,000-row cap and (oldest first) returned only September's calls, so live trips showed none.
    const tripsRes = await supabase.from("driver_active_trips")
      .select("alvys_trip_id, load_number, unit_id, status, driver:drivers(id, name), unit:units(id, number)");
    const tripIds = (tripsRes.data ?? []).map((t) => t.alvys_trip_id).filter(Boolean);
    const callsRes = tripIds.length === 0 ? { data: [], error: null } : await supabase.from("alvys_check_calls")
      .select("id, trip_id, load_number, trip_number, description, activity, response_type, driver_name, location_address, location_lat, location_lng, reefer_setpoint_temp, reefer_return_temp, created_at, created_by, unit_id")
      .in("trip_id", tripIds)
      .order("created_at", { ascending: false }) // newest first, so the 1,000-row cap can only ever drop the oldest calls
      .limit(1000);

    if (tripsRes.error) {
      setError(tripsRes.error.message);
      setActiveTrips([]);
      setCheckCalls([]);
      setLoading(false);
      return;
    }
    if (callsRes.error) {
      setError(callsRes.error.message);
      setActiveTrips([]);
      setCheckCalls([]);
      setLoading(false);
      return;
    }

    setActiveTrips(tripsRes.data ?? []);
    setCheckCalls(callsRes.data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  return { activeTrips, checkCalls, loading, error, reload: load };
}
