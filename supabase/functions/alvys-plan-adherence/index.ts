// Fleet Maintenance System — Operating Plan Adherence (KPI 10)
//
// Definition (framework): eligible completed loads executed per the final
// approved plan ÷ eligible completed loads × 100.
//
// Methodology (CLG, 2026-08-31): consistent with SC-01's "don't dispatch
// if not feasible" logic, a load's plan is treated as locked in the
// moment it first reaches Dispatched status -- that's the "final approved
// plan" checkpoint. "Executed per the final approved plan" means the
// load's schedule (ScheduledPickupAt, ScheduledDeliveryAt) and assigned
// driver were unchanged between that Dispatched snapshot and the load's
// last known state. Any change to either counts as a deviation --
// tractor/trailer reassignment isn't checked (not tracked in this sheet,
// same limitation as KPI 2).
//
// "Eligible completed loads" = loads that reached TripStatus "Delivered"
// at some snapshot, AND had a captured Dispatched snapshot to compare
// against (a load already past Dispatched before this sheet started
// tracking has no real checkpoint and is excluded, not counted as a
// failure).
//
// Completion date (for the requested range filter): DeliveredAt if the
// sheet has it populated; otherwise the SnapshotTime of the last
// observation, as a proxy -- DeliveredAt is frequently blank in this
// data source as of 2026-08-31 (see sheet-explore-trips' sample rows).
//
// Uses the same hourly Alvys backup sheet as KPI 2 / SC-01.
//
// Requires ALVYS_LOADS_SHEET_CSV_URLTRIPS secret (the published CSV link
// for the trips/loads backup tab).
//
// Memory (2026-12-02): the backup sheet is now ~53 MB / 334,000 rows, and reading it into one string and
// building an object per row hit WORKER_RESOURCE_LIMIT. It is now read as a stream, line by line, and only
// a compact per-load summary is kept (latest snapshot, first Dispatched snapshot, first populated
// DeliveredAt, whether the load was ever Delivered). Same result as before, memory proportional to loads.


const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function splitCsvLine(line: string): string[] {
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

// Same wall-clock-as-UTC handling as KPI 2 -- consistent relative
// ordering is all this needs, not true UTC time.
function parseSnapshotDate(s: string): number | null {
  const m = s.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}):(\d{2}))?$/);
  if (!m) return null;
  const [, mo, d, y, h, min, sec] = m;
  return Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h ?? 0), Number(min ?? 0), Number(sec ?? 0));
}

interface Snap {
  ms: number;
  pickup: number | null;
  delivery: number | null;
  driver: string;
}

interface LoadAgg {
  everDelivered: boolean;
  deliveredAtTs: number;          // snapshot time of the earliest row that had DeliveredAt populated
  deliveredAtMs: number | null;
  dispatch: Snap | null;          // earliest snapshot with TripStatus "Dispatched"
  final: Snap;                    // latest snapshot
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const { startDate, endDate } = await req.json();
    if (!startDate || !endDate) {
      return new Response(JSON.stringify({ error: "startDate and endDate (YYYY-MM-DD) are required" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const rangeStartMs = new Date(startDate + "T00:00:00Z").getTime();
    const requestedEndMs = new Date(endDate + "T23:59:59Z").getTime();
    const rangeEndMs = Math.min(requestedEndMs, Date.now());

    const csvUrl = Deno.env.get("ALVYS_LOADS_SHEET_CSV_URLTRIPS");
    if (!csvUrl) throw new Error("ALVYS_LOADS_SHEET_CSV_URLTRIPS secret not set");

    const res = await fetch(csvUrl);
    if (!res.ok || !res.body) throw new Error(`Sheet CSV fetch failed (${res.status}): ${(await res.text()).slice(0, 500)}`);

    const parseTs = (raw: string) => (raw ? new Date(raw).getTime() : null);

    let header: string[] | null = null;
    let iSnap = -1, iLoad = -1, iTripStatus = -1, iSchedPickup = -1, iSchedDelivery = -1, iDeliveredAt = -1, iDriver = -1;
    const byLoad = new Map<string, LoadAgg>();

    for await (const line of streamLines(res)) {
      if (header === null) {
        header = splitCsvLine(line);
        const idx = (name: string) => header!.indexOf(name);
        iSnap = idx("SnapshotTime"); iLoad = idx("LoadNumber"); iTripStatus = idx("TripStatus");
        iSchedPickup = idx("ScheduledPickupAt"); iSchedDelivery = idx("ScheduledDeliveryAt");
        iDeliveredAt = idx("DeliveredAt"); iDriver = idx("TripDriverId");
        if ([iSnap, iLoad, iTripStatus, iSchedPickup, iSchedDelivery, iDeliveredAt, iDriver].some((i) => i < 0)) {
          throw new Error(`Expected columns not found. Header was: ${header.join(", ")}`);
        }
        continue;
      }
      const cells = splitCsvLine(line);
      const ms = parseSnapshotDate(cells[iSnap] ?? "");
      const loadNumber = (cells[iLoad] ?? "").trim();
      if (ms == null || !loadNumber) continue;

      const snap: Snap = {
        ms,
        pickup: parseTs((cells[iSchedPickup] ?? "").trim()),
        delivery: parseTs((cells[iSchedDelivery] ?? "").trim()),
        driver: (cells[iDriver] ?? "").trim(),
      };
      const tripStatus = (cells[iTripStatus] ?? "").trim();
      const deliveredAt = parseTs((cells[iDeliveredAt] ?? "").trim());

      let a = byLoad.get(loadNumber);
      if (!a) {
        a = { everDelivered: false, deliveredAtTs: Infinity, deliveredAtMs: null, dispatch: null, final: snap };
        byLoad.set(loadNumber, a);
      }
      if (tripStatus === "Delivered") a.everDelivered = true;
      if (deliveredAt != null && ms < a.deliveredAtTs) { a.deliveredAtTs = ms; a.deliveredAtMs = deliveredAt; }
      if (tripStatus === "Dispatched" && (a.dispatch === null || ms < a.dispatch.ms)) a.dispatch = snap;
      if (ms >= a.final.ms) a.final = snap;
    }
    if (header === null) throw new Error("Sheet CSV was empty");

    let eligible = 0;
    let adherent = 0;
    let notDelivered = 0;
    let deliveredButNoDispatchCheckpoint = 0;
    const deviations: {
      loadNumber: string;
      scheduleChanged: boolean;
      driverChanged: boolean;
      plannedDriver: string;
      finalDriver: string;
    }[] = [];

    for (const [loadNumber, a] of byLoad) {
      if (!a.everDelivered) { notDelivered += 1; continue; }

      // Completion date: DeliveredAt if the sheet ever populated it for
      // this load, else the last snapshot's own time as a proxy.
      const deliveredAtMs = a.deliveredAtMs ?? a.final.ms;
      if (deliveredAtMs < rangeStartMs || deliveredAtMs > rangeEndMs) continue;

      const dispatchSnap = a.dispatch;
      if (!dispatchSnap) { deliveredButNoDispatchCheckpoint += 1; continue; }

      eligible += 1;
      const finalSnap = a.final;
      const scheduleChanged = dispatchSnap.pickup !== finalSnap.pickup || dispatchSnap.delivery !== finalSnap.delivery;
      const driverChanged = dispatchSnap.driver !== finalSnap.driver;

      if (!scheduleChanged && !driverChanged) {
        adherent += 1;
      } else {
        deviations.push({
          loadNumber,
          scheduleChanged,
          driverChanged,
          plannedDriver: dispatchSnap.driver || "(unassigned)",
          finalDriver: finalSnap.driver || "(unassigned)",
        });
      }
    }

    return new Response(JSON.stringify({
      cappedToNow: rangeEndMs < requestedEndMs,
      loadsTracked: byLoad.size,
      notDelivered,
      deliveredButNoDispatchCheckpoint,
      eligibleCompletedLoads: eligible,
      adherentLoads: adherent,
      adherencePct: eligible > 0 ? Math.round((adherent / eligible) * 1000) / 10 : null,
      deviations: deviations.slice(0, 25),
      deviationsTotal: deviations.length,
    }, null, 2), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
