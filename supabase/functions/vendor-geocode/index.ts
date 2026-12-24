// CLG OS -- repair shop database: geocode shops (vendors) that have an address but no coordinates yet.
//
// Provider (2026-12-24, the spec's provider was PENDING; owner asked about TruckDown, which has no public API):
//   * Street address -> US Census Bureau geocoder (free, no account or key). Address-range match, stored as quality 'street'.
//   * City + state only, or the Census found no match -> OpenStreetMap Nominatim city search, quality 'city' (the UI
//     labels these distances "approx."). Nominatim's usage policy: at most 1 request a second, identify the client --
//     both followed below. Only shop city/state names are sent, nothing about CLG.
//   * Neither works -> quality 'failed' (not retried until a person or a receipt changes the address).
// Swapping in Google / Mapbox later only means replacing geocodeStreet() / geocodeCity() and adding a secret.
//
// Service role only (pg_cron every 15 minutes, or a manual run). Processes up to `limit` shops per run (default 40).

import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const UA = "CLG-OS-fleet-maintenance/1.0 (vendor geocoder)";

async function geocodeStreet(street: string, city: string | null, state: string | null, zip: string | null) {
  const u = new URL("https://geocoding.geo.census.gov/geocoder/locations/address");
  u.searchParams.set("street", street);
  if (city) u.searchParams.set("city", city);
  if (state) u.searchParams.set("state", state);
  if (zip) u.searchParams.set("zip", zip);
  u.searchParams.set("benchmark", "Public_AR_Current");
  u.searchParams.set("format", "json");
  const r = await fetch(u, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`Census geocoder ${r.status}`);
  const j = await r.json();
  const m = j?.result?.addressMatches?.[0];
  if (!m?.coordinates) return null;
  return { lat: Number(m.coordinates.y), lng: Number(m.coordinates.x), quality: "street" as const };
}

async function geocodeCity(city: string, state: string | null, zip: string | null) {
  const u = new URL("https://nominatim.openstreetmap.org/search");
  if (zip && !city) u.searchParams.set("postalcode", zip);
  else u.searchParams.set("city", city);
  if (state) u.searchParams.set("state", state);
  u.searchParams.set("country", "us");
  u.searchParams.set("format", "json");
  u.searchParams.set("limit", "1");
  const r = await fetch(u, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`Nominatim ${r.status}`);
  const j = await r.json();
  if (!Array.isArray(j) || !j[0]) return null;
  return { lat: Number(j[0].lat), lng: Number(j[0].lon), quality: "city" as const };
}

Deno.serve(async (req) => {
  const auth = req.headers.get("Authorization") ?? "";
  let role = "";
  try { role = JSON.parse(atob(auth.replace(/^Bearer\s+/i, "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* not a JWT */ }
  if (role !== "service_role") return json({ error: "Service role only" }, 403);

  const body = await req.json().catch(() => ({}));
  const limit = Math.min(Number(body?.limit) || 40, 200);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: shops, error } = await admin.from("vendors")
    .select("id, name, street, city, state, zip")
    .is("lat", null).is("geocoded_at", null)
    .or("street.not.is.null,city.not.is.null,zip.not.is.null")
    .order("last_used_at", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) return json({ error: error.message }, 500);

  const out = { checked: 0, street: 0, city: 0, failed: 0, errors: [] as string[] };
  let lastNominatim = 0;
  for (const s of shops ?? []) {
    out.checked++;
    let hit: { lat: number; lng: number; quality: "street" | "city" } | null = null;
    try {
      if (s.street) hit = await geocodeStreet(s.street, s.city, s.state, s.zip);
      if (!hit && (s.city || s.zip)) {
        const wait = 1100 - (Date.now() - lastNominatim);
        if (wait > 0) await sleep(wait);
        lastNominatim = Date.now();
        hit = await geocodeCity(s.city, s.state, s.zip);
      }
    } catch (e) {
      out.errors.push(`${s.name}: ${e instanceof Error ? e.message : String(e)}`);
      continue; // provider trouble: leave it for the next run
    }
    const now = new Date().toISOString();
    const patch = hit
      ? { lat: hit.lat, lng: hit.lng, geocode_quality: hit.quality, geocoded_at: now }
      : { geocode_quality: "failed", geocoded_at: now };
    const { error: upErr } = await admin.from("vendors").update(patch).eq("id", s.id);
    if (upErr) { out.errors.push(`${s.name}: ${upErr.message}`); continue; }
    if (!hit) out.failed++; else if (hit.quality === "street") out.street++; else out.city++;
  }
  return json(out);
});
