import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

const UNIT_SELECT =
  "id, number, type, vin, is_active, current_location, driver_name, odometer, kill_switch_location, prepass_number, loves_rfid_number, " +
  "year, make, model, fuel_type, last_fuel_percent, samsara_synced_at, load_trip_id, domicile, warranty_status, " +
  "last_pm_date, pm_interval_days, last_pm_odometer, pm_interval_miles, last_annual_inspection_date, last_midtrip_date, midtrip_interval_days, " +
  "last_transmission_fluid_odometer, transmission_fluid_interval_miles, " +
  "last_engine_air_filter_date, engine_air_filter_interval_days, last_engine_air_filter_odometer, engine_air_filter_interval_miles, " +
  "last_cabin_air_filter_date, cabin_air_filter_interval_days, " +
  "last_differential_oil_odometer, differential_oil_interval_miles, " +
  "last_fuel_filter_date, fuel_filter_interval_days, last_fuel_filter_odometer, fuel_filter_interval_miles, " +
  "last_grease_fifth_wheel_date, grease_fifth_wheel_interval_days, last_grease_chassis_date, grease_chassis_interval_days, " +
  "ownership, owner_operator_assigned, plate_number, plate_state, plate_country, plate_expires_at, lease_reference, lease_status_note, in_service_date, " +
  "current_market_value, current_market_value_date, market_value_mom_depreciation_pct, " +
  "can_move_load, issue_tag, issue_tag_note, identity_locked";

const ORDER_SELECT =
  "id, category, description, complaint, cost, status, date_opened, date_closed, " +
  "invoice_ref, is_chargeback, chargeback_driver_name, vendor:vendors(name)";

const TRIP_SELECT =
  "load_number, destination_name, delivery_appointment_at, delivery_window_start, delivery_window_end, status";

export function useUnitDetail(unitId) {
  const [unit, setUnit] = useState(null);
  const [orders, setOrders] = useState([]);
  const [openDefects, setOpenDefects] = useState([]);
  const [recentFaults, setRecentFaults] = useState([]);
  const [trip, setTrip] = useState(null);
  const [hos, setHos] = useState(null);
  const [maintenanceDue, setMaintenanceDue] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!unitId) {
      setUnit(null);
      setOrders([]);
      setOpenDefects([]);
      setRecentFaults([]);
      setTrip(null);
      setHos(null);
      setMaintenanceDue([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    const [unitRes, ordersRes, defectsRes, faultsRes, tripRes, hosRes, maintenanceDueRes] = await Promise.all([
      supabase.from("units").select(UNIT_SELECT).eq("id", unitId).single(),
      supabase.from("work_orders").select(ORDER_SELECT).eq("unit_id", unitId).eq("voided", false).order("date_opened", { ascending: false }),
      supabase.from("dvir_defects").select("id, defect_type, created_at").eq("unit_id", unitId).eq("is_resolved", false)
        .order("created_at", { ascending: false }).limit(5),
      supabase.from("fault_events").select("id, dtc_code, dtc_description, samsara_reading_time, light_severity")
        .eq("unit_id", unitId).order("samsara_reading_time", { ascending: false }).limit(5),
      // Both single-row lookups return an error (not just null data) when no
      // row exists — most units aren't mid-trip or don't have a live HOS
      // read, so that's expected, not a real failure to surface.
      supabase.from("unit_current_trip").select(TRIP_SELECT).eq("unit_id", unitId).maybeSingle(),
      supabase.from("unit_hos_status").select("duty_status, drive_remaining_minutes, shift_remaining_minutes, cycle_remaining_minutes")
        .eq("unit_id", unitId).maybeSingle(),
      // Real, Alvys-sourced maintenance due data (dot_inspection, oil_change,
      // midtrip) -- separate from the manually-logged last_*_date/interval
      // fields above, which only reflect work orders/inspections closed in
      // this app and can silently disagree with what Alvys has on file.
      // Surfaced alongside the old tracker in UnitDrawer rather than
      // replacing it.
      supabase.from("unit_maintenance_due").select("kind, label, due_date, current_odometer, due_odometer, basis, synced_at").eq("unit_id", unitId),
    ]);
    if (unitRes.error) {
      setError(unitRes.error.message);
      setUnit(null);
    } else {
      setUnit(unitRes.data);
    }
    if (!ordersRes.error) setOrders(ordersRes.data ?? []);
    if (!defectsRes.error) setOpenDefects(defectsRes.data ?? []);
    if (!faultsRes.error) setRecentFaults(faultsRes.data ?? []);
    setTrip(tripRes.data ?? null);
    setHos(hosRes.data ?? null);
    setMaintenanceDue(maintenanceDueRes.error ? [] : (maintenanceDueRes.data ?? []));
    setLoading(false);
  }, [unitId]);

  useEffect(() => {
    load();
  }, [load]);

  const updateSchedule = async (fields) => {
    const { error: err } = await supabase.from("units").update(fields).eq("id", unitId);
    if (!err) await load();
    return err;
  };

  // Year/make/model/VIN are overwritten by the Alvys equipment sync every 6 hours, so edits go through
  // set_unit_identity(), which also locks them against the sync (lock=false hands control back to Alvys).
  const setIdentity = async ({ year, make, model, vin, lock = true }) => {
    const { error: err } = await supabase.rpc("set_unit_identity", {
      p_unit: unitId, p_year: year ? Number(year) : null, p_make: make ?? null, p_model: model ?? null, p_vin: vin ?? null, p_lock: lock,
    });
    if (!err) await load();
    return err;
  };

  // NHTSA VIN decode via the decode-vin edge function. Returns { result } or { error }.
  const decodeVin = async (vin) => {
    const { data, error: fnError } = await supabase.functions.invoke("decode-vin", { body: { vin } });
    if (fnError || data?.error) return { error: data?.error || fnError?.message };
    const r = data?.results?.[0];
    if (!r || r.error) return { error: r?.error || "No result" };
    return { result: r };
  };

  return { unit, orders, openDefects, recentFaults, trip, hos, maintenanceDue, loading, error, reload: load, updateSchedule, setIdentity, decodeVin };
}
