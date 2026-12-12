// brain-morning-brief -- builds the Company Brain "morning brief" (Closed / Stuck / Needs your call).
//
// Runs on a schedule (pg_cron -> run_brain_morning_brief() -> this function, weekdays 6:30 AM Eastern) with the service
// role key, or on demand when the owner presses "Refresh brief" (a normal user JWT that passes brain_is_owner()).
//
// READ-ONLY for the business: it reads candidate items from brain_brief_inputs() (Alvys loads + the Dispatch views),
// ranks them by dollars, asks Claude to rewrite each fact as one plain sentence (strict tool use, never invents
// numbers), and stores the result in brain_briefs. If the Claude call fails the plain facts are stored instead
// (summarized = false) so the brief never goes missing. It never sends anything, quotes, or changes records.
//
// Secrets: ANTHROPIC_API_KEY, SUPABASE_SERVICE_ROLE_KEY (set in Edge Functions -> Secrets, never in code).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import Anthropic from "npm:@anthropic-ai/sdk@0.69.0";

const MODEL = "claude-sonnet-5-5";
const MAX_PER_LIST = 5;
const LISTS = ["closed", "stuck", "needs_call"] as const;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

type Item = {
  list: string; entity: string; panel_key: string; customer: string | null; load_number?: string;
  dollars: number; source_url: string; fact: string;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Unauthorized" }, 401);

  // Allowed: the service role (scheduled run) or the Company Brain owner.
  // verify_jwt already checked the signature, so the role claim can be trusted.
  let role = "";
  try { role = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* not a JWT */ }
  if (role !== "service_role" && token !== serviceKey) {
    const userClient = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } } });
    const { data: isOwner, error } = await userClient.rpc("brain_is_owner");
    if (error || isOwner !== true) return json({ error: "Only the Company Brain owner can build the brief" }, 403);
  }

  const admin = createClient(url, serviceKey);

  // "Since" = the previous brief, or 24 hours ago. Never longer than 4 days (a long weekend).
  const { data: last } = await admin.from("brain_briefs").select("generated_at").order("generated_at", { ascending: false }).limit(1);
  const floor = Date.now() - 4 * 24 * 3600 * 1000;
  const prev = last?.[0]?.generated_at ? Date.parse(last[0].generated_at) : Date.now() - 24 * 3600 * 1000;
  const since = new Date(Math.max(prev, floor)).toISOString();

  const { data: inputs, error: inErr } = await admin.rpc("brain_brief_inputs", { p_since: since });
  if (inErr) return json({ error: `Could not read brief inputs: ${inErr.message}` }, 500);

  // Rank each list by dollars and keep the top few. Rank orders the whole brief: Closed, then Stuck, then Needs your call.
  const items: (Item & { rank: number; text: string; id: string })[] = [];
  LISTS.forEach((list, li) => {
    const rows: Item[] = (inputs?.[list] ?? []) as Item[];
    rows
      .sort((a, b) => Number(b.dollars ?? 0) - Number(a.dollars ?? 0))
      .slice(0, MAX_PER_LIST)
      .forEach((r, i) => items.push({ ...r, list, rank: li * 100 + i + 1, text: r.fact, id: `${list}-${i}` }));
  });

  // Ask Claude to phrase each fact as one short sentence. Facts only -- no new numbers, no judgement colours.
  let summarized = false;
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (apiKey && items.length > 0) {
    try {
      const client = new Anthropic({ apiKey });
      const msg = await client.messages.create({
        model: MODEL,
        max_tokens: 2000,
        system:
          "You write a morning brief for the owner of a trucking company group. Rewrite each fact as ONE short, plain sentence " +
          "(under 25 words). Use only the facts and numbers given; never add numbers, causes, thresholds or advice that are not in " +
          "the fact. Mention the entity (CLG Transportation or Capital Logistics Group) only when it is not obvious. Keep load numbers. " +
          "Dollar amounts are load revenue; write them like $1,236 only if the fact itself contains the amount. " +
          "Always answer by calling the write_brief tool once with every item.",
        tools: [{
          name: "write_brief",
          description: "Return one rewritten sentence per item id.",
          input_schema: {
            type: "object",
            properties: {
              items: {
                type: "array",
                items: {
                  type: "object",
                  properties: { id: { type: "string" }, text: { type: "string" } },
                  required: ["id", "text"],
                },
              },
            },
            required: ["items"],
          },
        }],
        messages: [{
          role: "user",
          content: JSON.stringify(items.map((i) => ({ id: i.id, list: i.list, entity: i.entity, fact: i.fact }))),
        }],
      });
      const block = msg.content.find((b) => b.type === "tool_use") as { input?: { items?: { id: string; text: string }[] } } | undefined;
      const byId = new Map((block?.input?.items ?? []).map((x) => [x.id, x.text]));
      let used = 0;
      for (const it of items) {
        const t = byId.get(it.id);
        if (t && t.trim()) { it.text = t.trim(); used++; }
      }
      summarized = used === items.length;
    } catch (e) {
      console.error("brain-morning-brief: Claude summary failed, storing plain facts:", e instanceof Error ? e.message : e);
    }
  }

  const stored = items.map((i) => ({
    list: i.list, text: i.text, entity: i.entity, panel_key: i.panel_key, source_url: i.source_url,
    rank: i.rank, dollars: Number(i.dollars ?? 0), customer: i.customer ?? null, load_number: i.load_number ?? null,
  }));
  const briefDate = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const { error: insErr } = await admin.from("brain_briefs").insert({ brief_date: briefDate, summarized, items: stored });
  if (insErr) return json({ error: `Could not store the brief: ${insErr.message}` }, 500);

  return json({ ok: true, brief_date: briefDate, items: stored.length, summarized, since });
});
