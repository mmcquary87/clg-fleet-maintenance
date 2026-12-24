// CLG OS -- Samsara device import for the device inventory (Fleet > Devices).
//
// Read-only against Samsara. Pulls /gateways (every gateway Samsara knows about: VG* = ELD on a tractor,
// AG* = asset gateway on a trailer; other gateway models are skipped) and records them in `devices`. Each trailer
// asset gateway also lists its accessory devices -- the trailer interior (cargo) sensors, model ACC-CRGO -- which are
// recorded as trailer_sensor devices on the same trailer. Dash cams (CM*) on tractors are skipped.
//   * a serial CLG OS has never seen -> added; if Samsara says which tractor / trailer it is on and that unit matches
//     one of ours, it is added as INSTALLED with an assignment opened (install date unknown), otherwise as in stock
//     with a note;
//   * a serial CLG OS already has -> only the Samsara columns are refreshed (health, last seen, the unit Samsara
//     reports it on). CLG OS's own status / unit / location are never overridden, so a mismatch shows up in the
//     app ("Samsara says unit 1234") for a person to resolve.
// (The separate Sensors API is not needed: it needs a permission the token lacks, but the accessories listed under
// each gateway already carry the sensors' serials.)
//
// Matching: tractors by units.samsara_vehicle_id (= the gateway's asset id), else VIN; trailers by VIN, else
// Samsara trailer name == unit number (trailer units only, and only when that number is unique).
//
// Caller: a signed-in admin / dispatcher / mechanic / operations / safety user, or the service role (pg_cron).
// Requires the SAMSARA_API secret.

import { createClient } from "npm:@supabase/supabase-js@2";

const BASE = "https://api.samsara.com";
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

async function fetchAll(path: string, params: Record<string, string> = {}) {
  const out: any[] = [];
  let after: string | undefined;
  for (let i = 0; i < 50; i++) {
    const url = new URL(BASE + path);
    Object.entries({ ...params, ...(after ? { after } : {}) }).forEach(([k, v]) => url.searchParams.set(k, v));
    const res = await fetch(url, { headers: { Authorization: `Bearer ${Deno.env.get("SAMSARA_API")}` } });
    const text = await res.text();
    if (!res.ok) throw new Error(`${path} failed (${res.status}): ${text.slice(0, 200)}`);
    const j = JSON.parse(text);
    out.push(...(j.data ?? []));
    if (!j.pagination?.hasNextPage) break;
    after = j.pagination.endCursor;
  }
  return out;
}

const norm = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await caller.auth.getUser();
    if (user) {
      const { data: prof } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
      if (!prof || !["admin", "dispatcher", "maintenance", "mechanic", "operations", "safety"].includes(prof.role)) return json({ error: "Not allowed to sync devices" }, 403);
    } else {
      let role = "";
      try { role = JSON.parse(atob(authHeader.replace(/^Bearer\s+/i, "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* not a JWT */ }
      if (role !== "service_role") return json({ error: "Not signed in" }, 401);
    }

    const [gateways, trailers] = await Promise.all([fetchAll("/gateways", { limit: "512" }), fetchAll("/fleet/trailers", { limit: "512" })]);
    const { data: units, error: uErr } = await admin.from("units").select("id, number, type, vin, samsara_vehicle_id");
    if (uErr) throw uErr;

    // ---- unit lookups
    const truckByVehicleId = new Map<string, any>(), truckByVin = new Map<string, any>();
    const trailerUnitByVin = new Map<string, any>(), trailerCounts = new Map<string, number>(), trailerUnitByNumber = new Map<string, any>();
    for (const u of units) {
      if (String(u.type) === "Truck") {
        if (u.samsara_vehicle_id) truckByVehicleId.set(String(u.samsara_vehicle_id), u);
        if (u.vin) truckByVin.set(String(u.vin).toLowerCase(), u);
      } else if (String(u.type) === "Trailer") {
        if (u.vin) trailerUnitByVin.set(String(u.vin).toLowerCase(), u);
        const k = String(u.number ?? "").trim().toLowerCase();
        trailerCounts.set(k, (trailerCounts.get(k) ?? 0) + 1);
      }
    }
    for (const u of units) {
      if (String(u.type) !== "Trailer") continue;
      const k = String(u.number ?? "").trim().toLowerCase();
      if (k && trailerCounts.get(k) === 1) trailerUnitByNumber.set(k, u);
    }
    const trailerUnitBySamsaraId = new Map<string, any>();
    for (const t of trailers) {
      const vin = t.externalIds?.["samsara.vin"];
      const u = (vin && trailerUnitByVin.get(String(vin).toLowerCase())) || trailerUnitByNumber.get(String(t.name ?? "").trim().toLowerCase());
      if (u) trailerUnitBySamsaraId.set(String(t.id), u);
    }

    // ---- what CLG OS already has
    const { data: existingRows, error: eErr } = await admin.from("devices").select("id, serial_number, kind, status, assigned_unit_id");
    if (eErr) throw eErr;
    const bySerial = new Map<string, any>(existingRows.map((d: any) => [norm(d.serial_number), d]));
    const installedKey = new Set(existingRows.filter((d: any) => d.status === "installed").map((d: any) => `${d.assigned_unit_id}|${d.kind}`));
    const unitNumberById = new Map<string, string>(units.map((u: any) => [u.id, u.number]));

    const now = new Date().toISOString();
    const newRows: any[] = [];
    const updates: Promise<any>[] = [];
    const skippedModels: Record<string, number> = {};
    const unmatched: string[] = [], mismatches: string[] = [], conflicts: string[] = [];
    let updated = 0;

    type Cand = { kind: string; serial: string; model: string | null; assetId: string | null; unit: any; health: string | null; lastSeen: string | null };
    const cands: Cand[] = [];
    for (const g of gateways) {
      const model = String(g.model ?? "");
      const kind = /^VG/i.test(model) ? "eld" : /^AG/i.test(model) ? "asset_gateway" : null;
      if (!kind) { skippedModels[model || "?"] = (skippedModels[model || "?"] ?? 0) + 1; continue; }
      const serial = String(g.serial ?? "").trim();
      if (!serial) continue;
      const assetId = g.asset?.id ? String(g.asset.id) : null;
      const unit = !assetId ? null
        : kind === "eld"
          ? (truckByVehicleId.get(assetId) ?? truckByVin.get(String(g.asset?.externalIds?.["samsara.vin"] ?? "").toLowerCase()))
          : trailerUnitBySamsaraId.get(assetId);
      const health = g.connectionStatus?.healthStatus ?? null;
      const lastSeen = g.connectionStatus?.lastConnected ?? null;
      cands.push({ kind, serial, model: g.model ?? null, assetId, unit, health, lastSeen });
      // Trailer interior sensors ride on the asset gateway; cameras (CM*) on tractors are not tracked here.
      if (kind === "asset_gateway") {
        for (const a of g.accessoryDevices ?? []) {
          const aModel = String(a.model ?? "");
          const aSerial = String(a.serial ?? "").trim();
          if (!aSerial || /^CM/i.test(aModel)) { if (aSerial) skippedModels[aModel] = (skippedModels[aModel] ?? 0) + 1; continue; }
          cands.push({ kind: "trailer_sensor", serial: aSerial, model: aModel || null, assetId, unit, health: health ? `Via gateway: ${health}` : null, lastSeen });
        }
      }
    }
    for (const c of cands) {
      const { kind, serial, assetId, unit, health, lastSeen } = c;
      const sam = { samsara_unit_id: unit?.id ?? null, samsara_health: health, samsara_last_seen: lastSeen, samsara_synced_at: now };
      const ex = bySerial.get(norm(serial));

      if (ex) {
        updated++;
        if (unit && ex.assigned_unit_id !== unit.id) mismatches.push(`${serial}: CLG OS ${ex.assigned_unit_id ? unitNumberById.get(ex.assigned_unit_id) : "not installed"}, Samsara ${unit.number}`);
        updates.push(admin.from("devices").update({ ...sam, model: c.model ?? undefined }).eq("id", ex.id));
        continue;
      }
      if (assetId && !unit) unmatched.push(`${serial} (${kind}, Samsara asset ${assetId})`);
      let status = "in_stock", assigned: string | null = null, location: string | null = null;
      if (unit) {
        if (kind !== "trailer_sensor" && installedKey.has(`${unit.id}|${kind}`)) {
          conflicts.push(`${serial} -> unit ${unit.number}`);
          location = "Samsara reports it on unit " + unit.number + " (CLG OS shows another device there)";
        } else { status = "installed"; assigned = unit.id; if (kind !== "trailer_sensor") installedKey.add(`${unit.id}|${kind}`); }
      } else {
        location = assetId ? "Samsara asset not matched to a unit" : "Registered in Samsara, not on an asset";
      }
      newRows.push({ kind, serial_number: serial, model: c.model, status, assigned_unit_id: assigned, location, notes: null, source: "samsara", created_by: "Samsara import", ...sam });
    }

    let insertedInstalled = 0, insertedSpare = 0;
    if (newRows.length) {
      const { data: ins, error: iErr } = await admin.from("devices").insert(newRows).select("id, serial_number, status, assigned_unit_id");
      if (iErr) throw iErr;
      const asg: any[] = [], evs: any[] = [];
      for (const r of ins ?? []) {
        if (r.status === "installed") {
          insertedInstalled++;
          asg.push({ device_id: r.id, unit_id: r.assigned_unit_id, assigned_by: "Samsara import", note: "Imported from Samsara (install date unknown)" });
          evs.push({ device_id: r.id, by_name: "Samsara import", event: "installed", detail: `Imported from Samsara — on unit ${unitNumberById.get(r.assigned_unit_id)}` });
        } else {
          insertedSpare++;
          evs.push({ device_id: r.id, by_name: "Samsara import", event: "added", detail: "Imported from Samsara (not installed on a matched unit)" });
        }
      }
      if (asg.length) { const { error } = await admin.from("device_assignments").insert(asg); if (error) throw error; }
      if (evs.length) { const { error } = await admin.from("device_events").insert(evs); if (error) throw error; }
    }
    const results = await Promise.all(updates);
    for (const r of results) if (r?.error) throw r.error;

    return json({
      gateways: gateways.length, insertedInstalled, insertedSpare, refreshedExisting: updated, skippedModels,
      unmatchedAssets: unmatched.length, unmatchedSample: unmatched.slice(0, 10),
      mismatches: mismatches.length, mismatchSample: mismatches.slice(0, 10), conflicts: conflicts.length, conflictSample: conflicts.slice(0, 10),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : (err && typeof err === "object" && "message" in err) ? String((err as { message: unknown }).message) : JSON.stringify(err);
    return json({ error: message }, 500);
  }
});
