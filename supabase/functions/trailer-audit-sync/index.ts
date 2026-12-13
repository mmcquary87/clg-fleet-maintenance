// trailer-audit-sync -- the "clg-trailer-audit" agent's data pull (every 20 minutes, pg_cron -> run_trailer_audit_sync()).
// READ-ONLY on Alvys: copies each recent trip's assigned truck + trailer and its stops (loading type, arrived/departed) into
// trip_trailer_assignments. The comparison with Samsara happens in the database (trailer_audit()). It writes nothing to Alvys,
// Samsara, drivers or customers. Stops carry loading type (Live / Hook / Drop / Drop&Hook) and coordinates for the loading-type audit. It also stamps its own agents row so the team (and Company Brain) can see when it last ran.
// Secrets: ALVYS_CLIENT_ID / ALVYS_CLIENT_SECRET, SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const ALVYS_TOKEN_URL = "https://auth.alvys.com/oauth/token";
const ALVYS_API_BASE = "https://integrations.alvys.com/api/p/v1.0";
const STATUSES = ["Dispatched", "In Transit", "Delivered"];
const PAGE_SIZE = 100;
const MAX_PAGES = 8;
const LOOKBACK_DAYS = 8;

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

async function alvysToken(): Promise<string> {
  const res = await fetch(ALVYS_TOKEN_URL, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: Deno.env.get("ALVYS_CLIENT_ID"), client_secret: Deno.env.get("ALVYS_CLIENT_SECRET"), audience: "https://api.alvys.com/public/", grant_type: "client_credentials" }),
  });
  if (!res.ok) throw new Error(`Alvys token request failed (${res.status})`);
  return (await res.json()).access_token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  let role = "";
  try { role = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* not a JWT */ }
  if (role !== "service_role") return json({ error: "Service role only" }, 403);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const stamp = (status: "ok" | "failed") => admin.from("agents").update({ last_run_at: new Date().toISOString(), last_status: status }).eq("key", "clg-trailer-audit");
  try {
    const at = await alvysToken();
    const end = new Date(); const start = new Date(end.getTime() - LOOKBACK_DAYS * 24 * 3600 * 1000);
    const trips: any[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await fetch(`${ALVYS_API_BASE}/trips/search`, {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
        body: JSON.stringify({ Page: page, PageSize: PAGE_SIZE, Status: STATUSES, PickupDateRange: { Start: start.toISOString(), End: end.toISOString() } }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`trips/search page ${page} failed (${res.status}): ${text.slice(0, 300)}`);
      const j = JSON.parse(text);
      trips.push(...(j.Items ?? []));
      if ((j.Items ?? []).length === 0 || trips.length >= j.Total) break;
    }
    const rows = trips.map((t) => ({
      alvys_trip_id: t.Id, trip_number: t.TripNumber ?? null, load_number: t.LoadNumber ?? null, status: t.Status ?? null,
      truck_alvys_id: t.Truck?.Id || null, trailer_alvys_id: t.Trailer?.Id || t.TrailerIds?.[0] || null, driver_alvys_id: t.Driver1?.Id || null,
      pickup_at: t.PickupDate ?? null, delivery_at: t.DeliveryDate ?? null, picked_up_at: t.PickedUpAt ?? null, delivered_at: t.DeliveredAt ?? null,
      stops: (t.Stops ?? []).map((s: any) => ({
        type: s.StopType, loading: s.LoadingType ?? null, name: s.CompanyName ?? null, city: s.Address?.City ?? null, state: s.Address?.State ?? null,
        arrived: s.ArrivedAt ?? null, departed: s.DepartedAt ?? null,
        lat: s.Coordinates?.Latitude ? parseFloat(s.Coordinates.Latitude) : null, lng: s.Coordinates?.Longitude ? parseFloat(s.Coordinates.Longitude) : null,
      })),
      synced_at: new Date().toISOString(),
    })).filter((r) => r.alvys_trip_id);
    for (let i = 0; i < rows.length; i += 100) {
      const { error } = await admin.from("trip_trailer_assignments").upsert(rows.slice(i, i + 100), { onConflict: "alvys_trip_id" });
      if (error) throw new Error(`upsert failed: ${error.message}`);
    }
    // Any flag the audit finds becomes a Next move for dispatch to check (internal note only -- nothing is sent to anyone).
    const { data: moves1, error: mErr } = await admin.rpc("generate_trailer_moves");
    if (mErr) console.error("generate_trailer_moves failed:", mErr.message);
    const { data: moves2, error: m2Err } = await admin.rpc("generate_trailer_loading_moves");
    if (m2Err) console.error("generate_trailer_loading_moves failed:", m2Err.message);
    const moves = (moves1 ?? 0) + (moves2 ?? 0);
    await stamp("ok");
    return json({ ok: true, trips: rows.length, withTrailer: rows.filter((r) => r.trailer_alvys_id).length, newMoves: moves ?? 0 });
  } catch (e) {
    await stamp("failed");
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
