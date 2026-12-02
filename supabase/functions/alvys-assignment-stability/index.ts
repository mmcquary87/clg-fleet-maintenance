// Fleet Maintenance System — 72-Hour Load Assignment Stability (KPI 2)
//
// Uses CLG's own hourly Alvys backup (a Google Sheet tab published as
// CSV, tracking LoadNumber/TripDriverId/ScheduledPickupAt snapshots over
// time) to detect driver-assignment churn before execution — data the
// live Alvys API can't give us, since it only shows current state.
//
// Definition (framework): eligible assignments unchanged from the
// 72-hour checkpoint through final release ÷ eligible assignments active
// at the 72-hour checkpoint × 100.
//
// Single source: ALVYS_LOADS_SHEET_CSV_URLTRIPS. An earlier version of
// this function also merged in a second "legacy" tab
// (ALVYS_LOADS_SHEET_CSV_URLASSIGNMENTS) for extra lookback depth, but
// that tab turned out to be a mirror of this one (same 11-column schema,
// same first-snapshot timestamp, same row count) rather than a genuinely
// older, separate history — so the merge added no real depth and was
// removed (2026-08-31). Real 72-hour-before-pickup coverage just needs
// this tab to keep accumulating hourly snapshots over the coming days.
//
// Approximations, stated plainly rather than hidden:
//  - "Final release" isn't a real timestamped event in this data — the
//    last snapshot at or before ScheduledPickupAt is used as a proxy.
//  - Driver-only. The sheet doesn't track TruckId, so tractor
//    reassignment isn't part of this calculation.
//
// Requires ALVYS_LOADS_SHEET_CSV_URLTRIPS secret (the published CSV link
// for the trips/loads backup tab).

//
// Memory (2026-12-02): the backup sheet grew to ~53 MB / 334,000 rows (hourly snapshots since 2026-08-26)
// and the original version, which read the whole CSV into one string and then built an object per row,
// hit WORKER_RESOURCE_LIMIT. It now reads the CSV as a stream, line by line, and keeps only a compact
// summary per load (earliest snapshot time, the first scheduled pickup seen, and the points in time at
// which the assigned driver changed). Same result, memory proportional to the number of loads.


const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function splitCsvLine(line: string): string[] {
  // Fast path: most lines have no quoted fields.
  if (line.indexOf('"') < 0) return line.split(",");
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuotes = !inQuotes;
    else if (c === "," && !inQuotes) { cells.push(cur); cur = ""; }
    else cur += c;
  }
  cells.push(cur);
  return cells;
}

// Reads a fetch Response body as lines without ever holding the whole file.
async function* streamLines(res: Response): AsyncGenerator<string> {
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line.length > 0) yield line;
    }
  }
  buf += dec.decode();
  const last = buf.replace(/\r$/, "");
  if (last.trim().length > 0) yield last;
}

// The sheet's SnapshotTime is wall-clock, not UTC -- treated as UTC here
// since we only need consistent relative ordering, not true UTC time.
function parseSnapshotDate(s: string): number | null {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?$/);
  if (!m) return null;
  const [, mo, d, y, h, min, sec] = m;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h ?? 0), Number(min ?? 0), Number(sec ?? 0));
}

// Per-load summary built while streaming.
interface LoadAgg {
  minTs: number;          // earliest snapshot time seen
  pickupTs: number;       // time of the earliest snapshot that carried a scheduled pickup
  pickupMs: number | null;
  ts: number[];           // times at which the assigned driver changed (first snapshot included)
  drv: string[];          // the driver from that time on
}

async function computeStability(
  lines: AsyncIterable<string>,
  opts: { rangeStartMs: number; rangeEndMs: number; checkpointMs: number },
) {
  const { rangeStartMs, rangeEndMs, checkpointMs } = opts;
  let header: string[] | null = null;
  let iSnap = -1, iLoad = -1, iSched = -1, iDriver = -1;
  const byLoad = new Map<string, LoadAgg>();
  let rowsRead = 0;

  for await (const line of lines) {
    if (header === null) {
      header = splitCsvLine(line);
      const idx = (name: string) => header!.indexOf(name);
      iSnap = idx("SnapshotTime"); iLoad = idx("LoadNumber"); iSched = idx("ScheduledPickupAt"); iDriver = idx("TripDriverId");
      if (iSnap < 0 || iLoad < 0 || iSched < 0 || iDriver < 0) {
        throw new Error(`Expected columns not found. Header was: ${header.join(", ")}`);
      }
      continue;
    }
    const cells = splitCsvLine(line);
    const snapshotMs = parseSnapshotDate(cells[iSnap] ?? "");
    const loadNumber = (cells[iLoad] ?? "").trim();
    if (snapshotMs == null || !loadNumber) continue;
    rowsRead += 1;
    const scheduledPickupRaw = (cells[iSched] ?? "").trim();
    const scheduledPickupMs = scheduledPickupRaw ? new Date(scheduledPickupRaw).getTime() : null;
    const tripDriverId = (cells[iDriver] ?? "").trim();

    let a = byLoad.get(loadNumber);
    if (!a) { a = { minTs: Infinity, pickupTs: Infinity, pickupMs: null, ts: [], drv: [] }; byLoad.set(loadNumber, a); }
    if (snapshotMs < a.minTs) a.minTs = snapshotMs;
    if (scheduledPickupMs != null && !Number.isNaN(scheduledPickupMs) && snapshotMs < a.pickupTs) { a.pickupTs = snapshotMs; a.pickupMs = scheduledPickupMs; }
    const n = a.ts.length;
    // Only keep a point when the driver changes (or time runs backwards): an unchanged snapshot adds nothing.
    if (n === 0 || snapshotMs < a.ts[n - 1] || a.drv[n - 1] !== tripDriverId) { a.ts.push(snapshotMs); a.drv.push(tripDriverId); }
  }
  if (header === null) throw new Error("Sheet CSV was empty");

  let eligible = 0;
  let stable = 0;
  let loadsInRange = 0;
  let loadsWithNoLeadTime = 0; // in range, but earliest snapshot isn't checkpointHours before pickup
  let loadsWithNoDriverAtCheckpoint = 0; // had lead time, but no driver assigned yet at that point
  const leadHoursSamples: number[] = [];
  const changedLoads: { loadNumber: string; checkpointDriver: string; finalDriver: string }[] = [];

  for (const [loadNumber, a] of byLoad) {
    const scheduledPickupMs = a.pickupMs;
    if (scheduledPickupMs == null) continue;
    if (scheduledPickupMs < rangeStartMs || scheduledPickupMs > rangeEndMs) continue;
    loadsInRange += 1;

    leadHoursSamples.push((scheduledPickupMs - a.minTs) / 3600000);

    const checkpointCutoff = scheduledPickupMs - checkpointMs;
    if (a.minTs > checkpointCutoff) { loadsWithNoLeadTime += 1; continue; } // no snapshot old enough to check

    const order = a.ts.map((_, i) => i).sort((x, y) => a.ts[x] - a.ts[y]);
    let checkpointDriver: string | null = null;
    let finalDriver: string | null = null;
    for (const i of order) {
      if (a.ts[i] <= checkpointCutoff) checkpointDriver = a.drv[i];
      if (a.ts[i] <= scheduledPickupMs) finalDriver = a.drv[i];
    }
    if (!checkpointDriver) { loadsWithNoDriverAtCheckpoint += 1; continue; } // tracked early enough, but unassigned at that point
    if (finalDriver === null) finalDriver = a.drv[order[order.length - 1]];

    eligible += 1;
    if (finalDriver === checkpointDriver) {
      stable += 1;
    } else {
      changedLoads.push({ loadNumber, checkpointDriver, finalDriver: finalDriver || "(unassigned)" });
    }
  }

  leadHoursSamples.sort((a, b) => a - b);
  const medianLeadHours = leadHoursSamples.length ? leadHoursSamples[Math.floor(leadHoursSamples.length / 2)] : null;

  return {
    totalSnapshotRows: rowsRead,
    loadsTracked: byLoad.size,
    loadsInRange,
    loadsWithNoLeadTime,
    loadsWithNoDriverAtCheckpoint,
    medianLeadHoursFromFirstSnapshotToPickup: medianLeadHours != null ? Math.round(medianLeadHours * 10) / 10 : null,
    maxLeadHoursObserved: leadHoursSamples.length ? Math.round(leadHoursSamples[leadHoursSamples.length - 1] * 10) / 10 : null,
    eligibleAssignments: eligible,
    stableAssignments: stable,
    stabilityPct: eligible > 0 ? Math.round((stable / eligible) * 1000) / 10 : null,
    changedLoads: changedLoads.slice(0, 25),
    changedLoadsTotal: changedLoads.length,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { startDate, endDate, checkpointHours } = await req.json();
    if (!startDate || !endDate) {
      return new Response(JSON.stringify({ error: "startDate and endDate (YYYY-MM-DD) are required" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const checkpointMs = (checkpointHours ?? 72) * 3600 * 1000;
    const rangeStartMs = new Date(startDate + "T00:00:00Z").getTime();
    // A load's assignment isn't truly "final" until its pickup has actually
    // happened -- a snapshot taken before then could still change. Cap the
    // effective range end at now so we never score a still-in-flight load
    // against a "final" snapshot that isn't final yet.
    const requestedEndMs = new Date(endDate + "T23:59:59Z").getTime();
    const rangeEndMs = Math.min(requestedEndMs, Date.now());

    const csvUrl = Deno.env.get("ALVYS_LOADS_SHEET_CSV_URLTRIPS");
    if (!csvUrl) throw new Error("ALVYS_LOADS_SHEET_CSV_URLTRIPS secret not set");

    const res = await fetch(csvUrl);
    if (!res.ok || !res.body) throw new Error(`Sheet CSV fetch failed (${res.status}): ${(await res.text()).slice(0, 500)}`);

    const result = await computeStability(streamLines(res), { rangeStartMs, rangeEndMs, checkpointMs });

    return new Response(JSON.stringify({
      checkpointHours: checkpointMs / 3600000,
      // True when the requested range's end date hadn't happened yet --
      // loads scheduled to pick up after "now" are excluded rather than
      // scored against a not-yet-final snapshot.
      cappedToNow: rangeEndMs < requestedEndMs,
      ...result,
    }, null, 2), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
