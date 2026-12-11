import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Device inventory (ELDs, trailer asset gateways, trailer interior sensors). Reads the inventory view; every write goes
// through the device_* database functions, which check the caller's role, validate the unit type and write the history.
export function useDevices() {
  const [devices, setDevices] = useState([]);
  const [units, setUnits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    const [{ data: d, error: dErr }, { data: u, error: uErr }] = await Promise.all([
      supabase.from("device_inventory_v").select("*").order("kind").order("serial_number").limit(5000),
      supabase.from("units").select("id, number, type, is_active").eq("is_active", true).order("number").limit(2000),
    ]);
    if (dErr || uErr) { setError((dErr || uErr).message); setDevices([]); } else { setError(null); setDevices(d ?? []); setUnits(u ?? []); }
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  // Each returns an error message or null, then refreshes the list.
  const run = async (fn) => {
    const { data, error: err } = await fn();
    if (err) return { error: err.message };
    await load();
    return { error: null, data };
  };
  const add = (kind, serial, model, location, notes) => run(() => supabase.rpc("device_add", { p_kind: kind, p_serial: serial, p_model: model || null, p_location: location || null, p_notes: notes || null }));
  const addMany = (kind, serials, model, location) => run(() => supabase.rpc("device_add_many", { p_kind: kind, p_serials: serials, p_model: model || null, p_location: location || null }));
  const assign = (id, unitId, note) => run(() => supabase.rpc("device_assign", { p_device_id: id, p_unit_id: unitId, p_note: note || null }));
  const unassign = (id, status, location, note) => run(() => supabase.rpc("device_unassign", { p_device_id: id, p_new_status: status, p_location: location || null, p_note: note || null }));
  const update = (id, model, status, location, notes) => run(() => supabase.rpc("device_update", { p_device_id: id, p_model: model || null, p_status: status, p_location: location || null, p_notes: notes || null }));
  const syncSamsara = async () => {
    const { data, error: err } = await supabase.functions.invoke("samsara-sync-devices", { body: {} });
    if (err) {
      let msg = err.message;
      try { const b = await err.context?.json?.(); if (b?.error) msg = b.error; } catch { /* keep */ }
      return { error: msg };
    }
    if (data?.error) return { error: data.error };
    await load();
    return { error: null, data };
  };

  const loadHistory = async (deviceId) => {
    const [{ data: assignments }, { data: events }] = await Promise.all([
      supabase.from("device_assignment_history_v").select("*").eq("device_id", deviceId).order("assigned_at", { ascending: false }),
      supabase.from("device_events").select("*").eq("device_id", deviceId).order("at", { ascending: false }).limit(100),
    ]);
    return { assignments: assignments ?? [], events: events ?? [] };
  };

  return { devices, units, loading, error, reload: load, add, addMany, assign, unassign, update, syncSamsara, loadHistory };
}

// A unit's own device history (used on the unit page).
export async function loadUnitDevices(unitId) {
  const [{ data: current }, { data: history }] = await Promise.all([
    supabase.from("device_inventory_v").select("*").eq("assigned_unit_id", unitId).order("kind"),
    supabase.from("device_assignment_history_v").select("*").eq("unit_id", unitId).order("assigned_at", { ascending: false }),
  ]);
  return { current: current ?? [], history: history ?? [] };
}
