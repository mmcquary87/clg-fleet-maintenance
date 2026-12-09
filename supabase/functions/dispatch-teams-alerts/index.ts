// CLG OS -- Dispatch Teams alerts (spec: "Teams at 6am, noon, 3pm, Fri 10am when any gap > 0";
// "Teams when a load has 1 business day left before scorecard").
//
// Read-only on CLG OS data; the only thing it ever writes is a message to a Teams incoming webhook
// (TEAMS_WEBHOOK_URL secret) and a row in dispatch_alert_log. With no TEAMS_WEBHOOK_URL it does
// nothing and says so, so the hourly schedule is safe to leave on. It never touches Alvys, drivers
// or customers.
//
// Slots are decided here in Eastern time (cron just calls hourly):
//   pressure : 6:00, 12:00, 15:00 ET every day, plus 10:00 ET on Fridays -- only if any watch-list gap > 0
//   scorecard: any hour, once per load, when a load has 1 business day or less left (or is already on it)
//
// Body (all optional): { "dryRun": true }  -> returns what it WOULD send, sends nothing, logs nothing.
//                      { "force": "pressure" | "scorecard" } -> ignore the time slot / dedupe (still needs the secret unless dryRun).

import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, null, 2), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function etParts(d = new Date()) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", hour12: false, year: "numeric", month: "2-digit", day: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { weekday: p.weekday, hour: Number(p.hour) % 24, key: `${p.year}-${p.month}-${p.day}T${String(Number(p.hour) % 24).padStart(2, "0")}` };
}
const fmtDay = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  try {
    const { dryRun = false, force = null } = await req.json().catch(() => ({}));
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const webhook = Deno.env.get("TEAMS_WEBHOOK_URL");
    if (!webhook && !dryRun) return json({ skipped: "TEAMS_WEBHOOK_URL is not set -- no alerts sent" });

    const et = etParts();
    const slotHours = et.weekday === "Fri" ? [6, 10, 12, 15] : [6, 12, 15];
    const messages: { kind: string; subject_key: string; text: string }[] = [];

    // --- Pressure: any watch-list gap > 0 at a slot hour
    if (force === "pressure" || slotHours.includes(et.hour)) {
      const slotKey = `slot:${et.key}`;
      const { data: already } = await supabase.from("dispatch_alert_log").select("id").eq("kind", "pressure").eq("subject_key", slotKey).maybeSingle();
      if (force === "pressure" || !already) {
        const { data: rows, error } = await supabase.from("dispatch_market_pressure_v").select("*").eq("is_watch", true).gt("gap", 0)
          .order("heat", { ascending: false }).order("day", { ascending: true });
        if (error) throw error;
        if ((rows ?? []).length > 0) {
          const top = rows!.slice(0, 6).map((r: any) => `• ${r.market} ${fmtDay(r.day)}: short ${r.gap} (need ${r.need}, have ${r.have})${r.scorecard_risk ? " — scorecard risk" : ""}`);
          messages.push({
            kind: "pressure", subject_key: slotKey,
            text: `**Dispatch pressure** — ${rows!.length} watch-list market-day${rows!.length === 1 ? "" : "s"} short\n\n${top.join("\n\n")}\n\nOpen CLG OS → Dispatch → Pressure.`,
          });
        }
      }
    }

    // --- Scorecard: 1 business day or less left, once per load
    {
      const { data: rows, error } = await supabase.from("dispatch_board_hygiene_v").select("load_number, customer_name, detail, driver_name").eq("issue_type", "scorecard_risk");
      if (error) throw error;
      const { data: sent } = await supabase.from("dispatch_alert_log").select("subject_key").eq("kind", "scorecard");
      const sentKeys = new Set((sent ?? []).map((s: any) => s.subject_key));
      const fresh = (rows ?? []).filter((r: any) => force === "scorecard" || !sentKeys.has(r.load_number));
      if (fresh.length > 0) {
        const lines = fresh.slice(0, 8).map((r: any) => `• Load ${r.load_number}${r.customer_name ? ` (${r.customer_name})` : ""}${r.driver_name ? ` — ${r.driver_name}` : ""}: ${r.detail}`);
        messages.push({
          kind: "scorecard", subject_key: fresh.map((r: any) => r.load_number).join(","),
          text: `**Scorecard risk** — ${fresh.length} load${fresh.length === 1 ? "" : "s"} with 1 business day or less left\n\n${lines.join("\n\n")}\n\nOpen CLG OS → Dispatch → Board cleanup.`,
        });
      }
    }

    if (dryRun) return json({ dryRun: true, etHour: et.hour, weekday: et.weekday, wouldSend: messages });
    const sentOut: string[] = [];
    for (const m of messages) {
      const res = await fetch(webhook!, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: m.text }) });
      if (!res.ok) throw new Error(`Teams webhook returned ${res.status}`);
      // one log row per scorecard load so each is only ever alerted once
      const keys = m.kind === "scorecard" ? m.subject_key.split(",") : [m.subject_key];
      for (const k of keys) await supabase.from("dispatch_alert_log").upsert({ kind: m.kind, subject_key: k, message: m.text }, { onConflict: "kind,subject_key" });
      sentOut.push(m.kind);
    }
    return json({ sent: sentOut, etHour: et.hour });
  } catch (err) {
    const message = err instanceof Error
      ? err.message
      : (err && typeof err === "object" && "message" in err)
        ? String((err as { message: unknown }).message)
        : JSON.stringify(err);
    return json({ error: message }, 500);
  }
});
