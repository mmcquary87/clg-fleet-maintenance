// empty-mile-diagnose -- explains WHY a truck's Samsara miles differ from its Alvys miles for one payroll week. READ-ONLY.
// For each truck: every Alvys trip touching the week (any status, incl. trips that began before / end after it) with its miles and times,
// and Samsara's miles for each DAY of the week with the loads active that day. Days with miles but no active load are the unexplained miles.
// POST { "week_start": "YYYY-MM-DD", "units": ["2071", "4813"] }. Service role, or a signed-in user who can see the Payroll audit page.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const ALVYS_TOKEN_URL = "https://auth.alvys.com/oauth/token";
const ALVYS_API_BASE = "https://integrations.alvys.com/api/p/v1.0";
const SAMSARA_BASE = "https://api.samsara.com";
const STATUSES = ["Dispatched", "In Transit", "Delivered", "Completed", "Invoiced", "Paid"];
const METERS_PER_MILE = 1609.344;
const haversine = (a: number, b: number, c: number, d: number) => {
  const R = 3958.8, rad = Math.PI / 180, dLat = (c - a) * rad, dLng = (d - b) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a * rad) * Math.cos(c * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};
async function sam(path: string) {
  const res = await fetch(`${SAMSARA_BASE}${path}`, { headers: { Authorization: `Bearer ${Deno.env.get("SAMSARA_API")}` } });
  return res.ok ? await res.json() : { error: res.status, text: (await res.text()).slice(0, 200) };
}
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function etMidnightUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  for (const off of [5, 4]) {
    const t = new Date(Date.UTC(y, m - 1, d, off, 0, 0));
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false }).format(t)) % 24;
    if (h === 0) return t;
  }
  return new Date(Date.UTC(y, m - 1, d, 5));
}
const addDays = (dateStr: string, n: number) => { const t = new Date(dateStr + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const etDate = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ms));

async function alvysToken(): Promise<string> {
  const res = await fetch(ALVYS_TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: Deno.env.get("ALVYS_CLIENT_ID"), client_secret: Deno.env.get("ALVYS_CLIENT_SECRET"), audience: "https://api.alvys.com/public/", grant_type: "client_credentials" }) });
  if (!res.ok) throw new Error(`Alvys token request failed (${res.status})`);
  return (await res.json()).access_token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = Deno.env.get("SUPABASE_URL")!;
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  let role = "";
  try { role = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* not a JWT */ }
  if (role !== "service_role") {
    const u = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data: ok } = await u.rpc("can_see_page", { p_key: "payrollAudit" });
    if (ok !== true) return json({ error: "Not allowed" }, 403);
  }
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    const body = await req.json().catch(() => ({}));
    const weekStart: string = body.week_start;
    const unitNumbers: string[] = (body.units ?? []).slice(0, 8).map(String);
    if (!weekStart || unitNumbers.length === 0) return json({ error: "week_start and units are required" }, 400);
    const { data: units } = await admin.from("units").select("id, number, alvys_asset_id, samsara_vehicle_id").eq("type", "Truck").in("number", unitNumbers);
    const byAlvys = new Map((units ?? []).map((u) => [u.alvys_asset_id as string, u]));
    const startUtc = etMidnightUtc(weekStart), endUtc = etMidnightUtc(addDays(weekStart, 7));

    // Alvys trips that start up to 10 days before the week through the end of it, any status; keep ours.
    const at = await alvysToken();
    const from = new Date(startUtc.getTime() - 10 * 24 * 3600 * 1000).toISOString();
    const trips: any[] = [];
    for (let page = 0; page < 20; page++) {
      const res = await fetch(`${ALVYS_API_BASE}/trips/search`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${at}` },
        body: JSON.stringify({ Page: page, PageSize: 150, Status: STATUSES, PickupDateRange: { Start: from, End: endUtc.toISOString() } }) });
      if (!res.ok) throw new Error(`trips/search failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
      const j = await res.json();
      trips.push(...(j.Items ?? []));
      if ((j.Items ?? []).length === 0 || trips.length >= j.Total) break;
      await sleep(300);
    }
    const out: any[] = [];
    for (const u of units ?? []) {
      const mine = trips.filter((t) => t.Truck?.Id === u.alvys_asset_id)
        .map((t) => ({
          load: t.LoadNumber, status: t.Status,
          picked_up: t.PickedUpAt ?? t.PickupDate ?? null, delivered: t.DeliveredAt ?? t.DeliveryDate ?? null,
          loaded: t.LoadedMileage?.Distance?.Value ?? null, empty: t.EmptyMileage?.Distance?.Value ?? null,
          loading: (t.Stops ?? []).map((s: any) => `${s.StopType?.[0]}:${s.LoadingType ?? "?"}`).join(" "),
          route: (t.Stops ?? []).map((s: any) => s.Address?.City).filter(Boolean).join(" > "),
        }))
        .filter((t) => { const b = Date.parse(t.delivered ?? ""), a = Date.parse(t.picked_up ?? ""); return (Number.isNaN(b) ? true : b >= startUtc.getTime() - 24 * 3600 * 1000) && (Number.isNaN(a) ? true : a < endUtc.getTime()); })
        .sort((x, y) => String(x.picked_up).localeCompare(String(y.picked_up)));
      // Samsara miles per day (Eastern days).
      const days: any[] = [];
      if (u.samsara_vehicle_id) {
        for (let d = 0; d < 7; d++) {
          const ds = addDays(weekStart, d), s = etMidnightUtc(ds), e = etMidnightUtc(addDays(ds, 1));
          const r = new URL(`${SAMSARA_BASE}/fleet/reports/vehicles/fuel-energy`);
          r.searchParams.set("startDate", s.toISOString()); r.searchParams.set("endDate", e.toISOString()); r.searchParams.set("vehicleIds", u.samsara_vehicle_id); r.searchParams.set("energyType", "fuel");
          const res = await fetch(r, { headers: { Authorization: `Bearer ${Deno.env.get("SAMSARA_API")}` } });
          const j = res.ok ? await res.json() : null;
          const miles = (j?.data?.vehicleReports ?? []).reduce((a: number, x: any) => a + (x.distanceTraveledMeters ?? 0) / METERS_PER_MILE, 0);
          const active = mine.filter((t) => { const a = Date.parse(t.picked_up ?? ""), b = Date.parse(t.delivered ?? ""); return !Number.isNaN(a) && !Number.isNaN(b) && a < e.getTime() && b >= s.getTime(); }).map((t) => t.load);
          days.push({ date: ds, samsara_miles: Math.round(miles), loads_active: active });
        }
      }
      // Cross-check Samsara three ways: weekly fuel-energy report, odometer (first/last reading), and the raw GPS track.
      let fuelWeek: number | null = null, odo: any = null, gps: any = null;
      if (u.samsara_vehicle_id) {
        const wr = new URL(`${SAMSARA_BASE}/fleet/reports/vehicles/fuel-energy`);
        wr.searchParams.set("startDate", startUtc.toISOString()); wr.searchParams.set("endDate", endUtc.toISOString()); wr.searchParams.set("vehicleIds", u.samsara_vehicle_id); wr.searchParams.set("energyType", "fuel");
        const wj = await (await fetch(wr, { headers: { Authorization: `Bearer ${Deno.env.get("SAMSARA_API")}` } })).json().catch(() => null);
        fuelWeek = Math.round((wj?.data?.vehicleReports ?? []).reduce((a: number, x: any) => a + (x.distanceTraveledMeters ?? 0) / METERS_PER_MILE, 0));
        const readings = async (a: Date, b: Date) => {
          const j: any = await sam(`/fleet/vehicles/stats/history?vehicleIds=${u.samsara_vehicle_id}&types=obdOdometerMeters&startTime=${a.toISOString()}&endTime=${b.toISOString()}`);
          return ((j.data?.[0]?.obdOdometerMeters ?? []) as any[]).map((r) => ({ t: Date.parse(r.time), m: r.value }));
        };
        const first = (await readings(startUtc, new Date(startUtc.getTime() + 36 * 3600 * 1000))).sort((p, q) => p.t - q.t)[0];
        const last = (await readings(new Date(endUtc.getTime() - 36 * 3600 * 1000), endUtc)).sort((p, q) => q.t - p.t)[0];
        odo = first && last ? { start_mi: Math.round(first.m / METERS_PER_MILE), end_mi: Math.round(last.m / METERS_PER_MILE), miles: Math.round((last.m - first.m) / METERS_PER_MILE), first_at: new Date(first.t).toISOString(), last_at: new Date(last.t).toISOString() } : { note: "no odometer readings at the week edges" };
        // GPS track, one day at a time, summed point to point.
        let gm = 0, pts = 0;
        for (let d = 0; d < (body.gps === false ? 0 : 7); d++) {
          const ds = addDays(weekStart, d), s0 = etMidnightUtc(ds), e0 = etMidnightUtc(addDays(ds, 1));
          let after = ""; let prev: any = null;
          for (let pg = 0; pg < 12; pg++) {
            const j: any = await sam(`/fleet/vehicles/stats/history?vehicleIds=${u.samsara_vehicle_id}&types=gps&startTime=${s0.toISOString()}&endTime=${e0.toISOString()}${after ? `&after=${after}` : ""}`);
            for (const g of j.data?.[0]?.gps ?? []) { if (prev) { const dd = haversine(prev.latitude, prev.longitude, g.latitude, g.longitude), hrs = (Date.parse(g.time) - Date.parse(prev.time)) / 3600000; if (dd >= 0.03 && (hrs <= 0 || dd / hrs <= 120)) gm += dd; } prev = g; pts++; }
            if (!j.pagination?.hasNextPage) break;
            after = j.pagination.endCursor;
          }
        }
        gps = { miles: Math.round(gm), points: pts };
      }
      // Actual deadhead between each delivery and the next pickup (odometer at both moments) vs the empty miles Alvys has on the next trip.
      const legs: any[] = [];
      if (u.samsara_vehicle_id) {
        const odoAt = async (ms: number) => {
          const j: any = await sam(`/fleet/vehicles/stats/history?vehicleIds=${u.samsara_vehicle_id}&types=obdOdometerMeters&startTime=${new Date(ms - 45 * 60000).toISOString()}&endTime=${new Date(ms + 45 * 60000).toISOString()}`);
          const r = ((j.data?.[0]?.obdOdometerMeters ?? []) as any[]).map((x) => ({ t: Date.parse(x.time), m: x.value })).sort((p, q) => Math.abs(p.t - ms) - Math.abs(q.t - ms))[0];
          return r ? r.m : null;
        };
        for (let i = 1; i < mine.length; i++) {
          const a = Date.parse(mine[i - 1].delivered ?? ""), b = Date.parse(mine[i].picked_up ?? "");
          if (Number.isNaN(a) || Number.isNaN(b) || b <= a) continue;
          const oa = await odoAt(a), ob = await odoAt(b);
          legs.push({ after_load: mine[i - 1].load, next_load: mine[i].load, from: mine[i - 1].route.split(" > ").pop(), to: mine[i].route.split(" > ")[0], gap_hours: Math.round((b - a) / 36e5),
            odometer_miles: oa !== null && ob !== null ? Math.round((ob - oa) / METERS_PER_MILE) : null, alvys_empty_on_next_trip: mine[i].empty });
        }
      }
      out.push({ truck: u.number, legs, fuel_energy_week: fuelWeek, odometer: odo, gps_track: gps, trips: mine, days, samsara_week: days.reduce((a, x) => a + x.samsara_miles, 0),
        miles_on_days_with_no_load: days.filter((x) => x.loads_active.length === 0).reduce((a, x) => a + x.samsara_miles, 0) });
    }
    return json({ week_start: weekStart, trucks: out });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
