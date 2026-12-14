// odometer-daily -- stores one odometer reading per CLG truck per Eastern day in unit_odometer_daily (miles). READ-ONLY on Samsara.
//   Nightly (~11:55 PM ET, pg_cron -> run_odometer_daily()): the truck's current odometer (obdOdometerMeters snapshot, all trucks in one call).
//   Backfill: POST { "backfill_days": 14 } -> for each of the last N days, the LAST reading at or before 11:59 PM ET (looking back up to 7 days:
//   Samsara only logs an odometer while the truck runs, and a parked truck's odometer does not change).
// Service role only. Secrets: SAMSARA_API, SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const SAMSARA_BASE = "https://api.samsara.com";
const METERS_PER_MILE = 1609.344;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const etDate = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(ms));
const addDays = (dateStr: string, n: number) => { const t = new Date(dateStr + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
function etMidnightUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  for (const off of [5, 4]) {
    const t = new Date(Date.UTC(y, m - 1, d, off, 0, 0));
    const h = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hour12: false }).format(t)) % 24;
    if (h === 0) return t;
  }
  return new Date(Date.UTC(y, m - 1, d, 5));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  let role = "";
  try { role = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* not a JWT */ }
  if (role !== "service_role") return json({ error: "Service role only" }, 403);
  const key = Deno.env.get("SAMSARA_API");
  if (!key) return json({ error: "SAMSARA_API is not set" }, 500);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    const body = await req.json().catch(() => ({}));
    const { data: trucks, error } = await admin.from("units").select("id, number, samsara_vehicle_id").eq("type", "Truck").eq("is_active", true).not("samsara_vehicle_id", "is", null);
    if (error) throw error;
    const byVehicle = new Map((trucks ?? []).map((u) => [u.samsara_vehicle_id as string, u]));
    const rows: any[] = [];

    if (!body.backfill_days) {
      // Snapshot: current odometer for every truck, stored under today's Eastern date.
      const today = etDate(Date.now());
      const ids = [...byVehicle.keys()];
      for (let i = 0; i < ids.length; i += 50) {
        const u = new URL(`${SAMSARA_BASE}/fleet/vehicles/stats`);
        u.searchParams.set("vehicleIds", ids.slice(i, i + 50).join(",")); u.searchParams.set("types", "obdOdometerMeters");
        const res = await fetch(u, { headers: { Authorization: `Bearer ${key}` } });
        if (!res.ok) throw new Error(`Samsara stats failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
        for (const v of (await res.json()).data ?? []) {
          const unit = byVehicle.get(v.id); const m = v.obdOdometerMeters?.value;
          if (unit && typeof m === "number") rows.push({ unit_id: unit.id, reading_date: today, odometer_miles: Math.round((m / METERS_PER_MILE) * 10) / 10, source: "snapshot" });
        }
      }
    } else {
      // Backfill: the last reading at or before 11:59 PM ET for each of the last N days.
      const days = Math.min(Number(body.backfill_days), 30);
      const list = [...byVehicle.entries()];
      const tasks: [string, any, string][] = [];
      for (let d = 1; d <= days; d++) for (const [vid, unit] of list) tasks.push([vid, unit, addDays(etDate(Date.now()), -d)]);
      let next = 0;
      const worker = async () => {
        while (next < tasks.length) {
          const [vid, unit, date] = tasks[next++];
          const target = etMidnightUtc(addDays(date, 1)).getTime() - 60000; // 11:59 PM ET on `date`
          // Last reading at or before the cutoff: look back one day at a time (up to 7 days), reading every page of a window.
          let r: { t: number; m: number } | undefined;
          for (let back = 0; back < 7 && !r; back++) {
            const to = target - back * 24 * 3600000, from = to - 24 * 3600000;
            let after = "";
            for (let pg = 0; pg < 20; pg++) {
              const u = new URL(`${SAMSARA_BASE}/fleet/vehicles/stats/history`);
              u.searchParams.set("vehicleIds", vid); u.searchParams.set("types", "obdOdometerMeters");
              u.searchParams.set("startTime", new Date(from).toISOString()); u.searchParams.set("endTime", new Date(to).toISOString());
              if (after) u.searchParams.set("after", after);
              const res = await fetch(u, { headers: { Authorization: `Bearer ${key}` } });
              if (!res.ok) break;
              const j = await res.json();
              for (const x of (j.data?.[0]?.obdOdometerMeters ?? []) as any[]) { const t = Date.parse(x.time); if (!r || t > r.t) r = { t, m: x.value }; }
              if (!j.pagination?.hasNextPage) break;
              after = j.pagination.endCursor;
            }
          }
          if (r) rows.push({ unit_id: unit.id, reading_date: date, odometer_miles: Math.round((r.m / METERS_PER_MILE) * 10) / 10, source: "backfill" });
        }
      };
      await Promise.all(Array.from({ length: 5 }, worker));
    }
    for (let i = 0; i < rows.length; i += 200) {
      const { error: uErr } = await admin.from("unit_odometer_daily").upsert(rows.slice(i, i + 200), { onConflict: "unit_id,reading_date", ignoreDuplicates: false });
      if (uErr) throw new Error(`upsert failed: ${uErr.message}`);
    }
    return json({ ok: true, trucks: byVehicle.size, readings: rows.length, mode: body.backfill_days ? "backfill" : "snapshot" });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
