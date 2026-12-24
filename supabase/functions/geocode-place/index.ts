// CLG OS -- Find a shop: turn "where is the breakdown?" into a map point.
//
// Input { q }: a street address, "City, ST", a highway exit / landmark ("I-75 exit 285 Alachua FL"), or a pasted
// "lat, lng". Tries, in order: lat,lng as typed -> US Census geocoder (street addresses; free, no key) -> OpenStreetMap
// Nominatim free-text search (cities, landmarks, exits; 1 request per call, identified client) -> Photon (komoot, same
// OpenStreetMap data; Nominatim refuses some cloud networks). Returns
// { lat, lng, label, quality: 'exact' | 'street' | 'place' } or { error }. Mile markers usually aren't in either
// database -- the page tells the dispatcher to use the nearest exit / town or paste a map pin instead.
// Only signed-in users who can run shop recommendations may call it. Nothing about CLG is sent -- only the typed place.

import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const UA = "CLG-OS-fleet-maintenance/1.0 (breakdown locator)";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: allowed, error: permErr } = await caller.rpc("shopdb_can_recommend");
    if (permErr || !allowed) return json({ error: "Not allowed" }, 403);

    const { q } = await req.json().catch(() => ({ q: "" }));
    const text = String(q ?? "").trim().slice(0, 200);
    if (!text) return json({ error: "Type where the truck is" }, 400);

    const pin = text.match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
    if (pin) return json({ lat: Number(pin[1]), lng: Number(pin[2]), label: text, quality: "exact" });

    const c = new URL("https://geocoding.geo.census.gov/geocoder/locations/onelineaddress");
    c.searchParams.set("address", text);
    c.searchParams.set("benchmark", "Public_AR_Current");
    c.searchParams.set("format", "json");
    const cr = await fetch(c, { headers: { "User-Agent": UA } });
    if (cr.ok) {
      const m = (await cr.json())?.result?.addressMatches?.[0];
      if (m?.coordinates) return json({ lat: Number(m.coordinates.y), lng: Number(m.coordinates.x), label: m.matchedAddress ?? text, quality: "street" });
    }

    const n = new URL("https://nominatim.openstreetmap.org/search");
    n.searchParams.set("q", text);
    n.searchParams.set("countrycodes", "us");
    n.searchParams.set("format", "json");
    n.searchParams.set("limit", "1");
    const tried: string[] = [`census ${cr.status}`];
    const nr = await fetch(n, { headers: { "User-Agent": UA, "Accept-Language": "en" } });
    tried.push(`nominatim ${nr.status}`);
    if (nr.ok) {
      const j = await nr.json();
      if (Array.isArray(j) && j[0]) return json({ lat: Number(j[0].lat), lng: Number(j[0].lon), label: j[0].display_name ?? text, quality: "place" });
    }

    // Photon (komoot, OpenStreetMap data) -- Nominatim's public service refuses some cloud networks.
    const ph = new URL("https://photon.komoot.io/api/");
    ph.searchParams.set("q", text);
    ph.searchParams.set("limit", "5");
    ph.searchParams.set("lang", "en");
    const pr = await fetch(ph, { headers: { "User-Agent": UA } });
    tried.push(`photon ${pr.status}`);
    if (pr.ok) {
      const f = ((await pr.json())?.features ?? []).find((x: any) => x?.properties?.countrycode === "US");
      if (f?.geometry?.coordinates) {
        const pp = f.properties ?? {};
        const label = [pp.name, pp.city, pp.state].filter(Boolean).filter((v: string, i: number, a: string[]) => a.indexOf(v) === i).join(", ");
        return json({ lng: Number(f.geometry.coordinates[0]), lat: Number(f.geometry.coordinates[1]), label: label || text, quality: "place" });
      }
    }
    return json({ error: "Couldn't find that place. Try the nearest town or exit, or paste a map pin (lat, lng).", tried }, 404);
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
