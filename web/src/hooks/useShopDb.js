import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";

// Repair shop database (vendors as shops): review queues, capabilities, settings and breakdown recommendations.
// Every write goes through RLS / security-definer functions -- approving, do-not-use and merging are admin + maintenance
// only on the server, whatever this hook is asked to do.

const SHOP_COLS =
  "id, name, status, do_not_use_reason, street, city, state, zip, phone, phone_normalized, contact_email, website, " +
  "is_mobile_service, is_24_7, lat, lng, geocode_quality, location_source, first_seen_at, last_used_at, address, field_sources";

export function usePendingShops(enabled = true) {
  const [shops, setShops] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    if (!enabled) { setLoading(false); return; }
    setLoading(true);
    const { data, error: err } = await supabase.from("vendors").select(SHOP_COLS).eq("status", "pending_review").order("first_seen_at", { ascending: false });
    setError(err?.message ?? null);
    setShops(data ?? []);
    setLoading(false);
  }, [enabled]);
  useEffect(() => { load(); }, [load]);
  return { shops, loading, error, reload: load };
}

export function useDuplicateCandidates(enabled = true) {
  const [pairs, setPairs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    if (!enabled) { setLoading(false); return; }
    setLoading(true);
    const { data, error: err } = await supabase.from("vendor_duplicate_candidates")
      .select(`id, similarity, reason, status, a:vendors!vendor_duplicate_candidates_vendor_a_fkey(${SHOP_COLS}), b:vendors!vendor_duplicate_candidates_vendor_b_fkey(${SHOP_COLS})`)
      .eq("status", "open").order("similarity", { ascending: false }).limit(200);
    setError(err?.message ?? null);
    setPairs((data ?? []).filter((p) => p.a && p.b));
    setLoading(false);
  }, [enabled]);
  useEffect(() => { load(); }, [load]);
  return { pairs, loading, error, reload: load };
}

export async function setShopStatus(id, status, reason = null) {
  const { error } = await supabase.from("vendors").update({ status, do_not_use_reason: status === "do_not_use" ? reason : null }).eq("id", id);
  return error?.message ?? null;
}

export async function mergeShops(keepId, mergeId) {
  const { data, error } = await supabase.rpc("vendor_merge", { p_keep: keepId, p_merge: [mergeId] });
  return { data, error: error?.message ?? null };
}

export async function markNotDuplicate(pairId, who) {
  const { error } = await supabase.from("vendor_duplicate_candidates")
    .update({ status: "not_duplicate", resolved_by: who ?? null, resolved_at: new Date().toISOString() }).eq("id", pairId);
  return error?.message ?? null;
}

export function useShopProfile(vendorId) {
  const [shop, setShop] = useState(null);
  const [caps, setCaps] = useState([]);
  const [aliases, setAliases] = useState([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    if (!vendorId || vendorId === "none") { setLoading(false); return; }
    setLoading(true);
    const [s, c, a] = await Promise.all([
      supabase.from("vendors").select(SHOP_COLS).eq("id", vendorId).maybeSingle(),
      supabase.from("vendor_capabilities").select("*").eq("vendor_id", vendorId).order("job_count", { ascending: false }),
      supabase.from("vendor_aliases").select("alias_name, alias_city").eq("vendor_id", vendorId).limit(20),
    ]);
    setShop(s.data ?? null);
    setCaps(c.data ?? []);
    setAliases(a.data ?? []);
    setLoading(false);
  }, [vendorId]);
  useEffect(() => { load(); }, [load]);
  return { shop, caps, aliases, loading, reload: load };
}

export function useRecoSettings() {
  const [settings, setSettings] = useState([]);
  const load = useCallback(async () => {
    const { data } = await supabase.from("vendor_reco_settings").select("*").order("key");
    setSettings(data ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);
  const save = async (key, value, confirm) => {
    const { error } = await supabase.from("vendor_reco_settings")
      .update({ value, status: confirm ? "confirmed" : "pending", updated_at: new Date().toISOString() }).eq("key", key);
    if (!error) await load();
    return error?.message ?? null;
  };
  return { settings, reload: load, save };
}

export async function recommendShops({ unitId, category, canMove, lat, lng, workOrderId }) {
  const { data, error } = await supabase.rpc("breakdown_recommend", {
    p_unit: unitId, p_category: category, p_can_move: canMove,
    p_lat: lat ?? null, p_lng: lng ?? null, p_work_order: workOrderId ?? null, p_driver_id: null,
  });
  return { data, error: error?.message ?? null };
}

export async function chooseShop({ recoId, vendorId, createWorkOrder, note }) {
  const { data, error } = await supabase.rpc("breakdown_choose", {
    p_reco: recoId, p_vendor: vendorId, p_create_work_order: !!createWorkOrder, p_note: note ?? null,
  });
  return { data, error: error?.message ?? null };
}

export function shopAddress(s) {
  if (!s) return "";
  const line = [s.street, s.city, [s.state, s.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return line || s.address || "";
}

export function mapsLink(s) {
  if (s?.lat != null && s?.lng != null) return `https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}`;
  const a = shopAddress(s);
  return a ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.name ?? ""} ${a}`)}` : null;
}
