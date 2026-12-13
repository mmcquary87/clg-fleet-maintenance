// next-moves-run -- every 15 minutes (pg_cron -> run_next_moves()). Two jobs:
//   1. generate_next_moves(): adds rule-based "next moves" (e.g. empty driver on a truck with repeat repairs).
//   2. Nudge Teams about open moves that have not been announced yet (one message per move, once).
// It NEVER contacts a driver, customer or vendor. The only outbound call is the Teams incoming webhook
// (TEAMS_WEBHOOK_URL secret); without it the nudge is skipped and moves simply wait in CLG OS -> Dispatch -> Next moves.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  let role = "";
  try { role = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* not a JWT */ }
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // Service role (schedule) or a signed-in dispatch user pressing "Check now" (generate_next_moves checks their access itself).
  let generated = 0;
  if (role === "service_role") {
    const { data, error } = await admin.rpc("generate_next_moves");
    if (error) return json({ error: error.message }, 500);
    generated = data ?? 0;
  } else {
    const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data, error } = await userClient.rpc("generate_next_moves");
    if (error) return json({ error: error.message }, 403);
    generated = data ?? 0;
  }

  const webhook = Deno.env.get("TEAMS_WEBHOOK_URL");
  if (!webhook) return json({ generated, teams: "TEAMS_WEBHOOK_URL is not set -- no Teams nudge sent" });

  const { data: fresh, error: fErr } = await admin.from("next_moves").select("id, title, why, priority, recipient_name, channel")
    .eq("status", "open").is("notified_at", null).order("priority").order("created_at").limit(10);
  if (fErr) return json({ error: fErr.message }, 500);
  if (!fresh || fresh.length === 0) return json({ generated, notified: 0 });

  const lines = fresh.map((m) => `• ${m.priority === 1 ? "**First:** " : ""}${m.title}${m.why ? ` — ${m.why}` : ""}`);
  const res = await fetch(webhook, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: `**Next moves** — ${fresh.length} waiting\n\n${lines.join("\n\n")}\n\nOpen CLG OS → Dispatch → Next moves for the ready-to-send messages.` }),
  });
  if (!res.ok) return json({ generated, error: `Teams webhook returned ${res.status}` }, 502);
  await admin.from("next_moves").update({ notified_at: new Date().toISOString() }).in("id", fresh.map((m) => m.id));
  return json({ generated, notified: fresh.length });
});
