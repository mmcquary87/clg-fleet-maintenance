// Plain-text recap for the weekly email: built from coaching_items so the numbers always match the screen.
const STATUS_LABEL = { open: "Open", coached: "Coached", follow_up: "Needs follow-up", not_yet: "Not yet" };
export { STATUS_LABEL };

const fmtDay = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
const num = (n) => (n === null || n === undefined ? "—" : Number(n).toFixed(1).replace(/\.0$/, ""));

export function scoreChange(item) {
  if (item.prior_score === null || item.prior_score === undefined) return null;
  return Number(item.overall_score) - Number(item.prior_score);
}

export function behaviorLine(b) {
  return `${b.behavior} (${b.count_60d} in 60 days${b.count_week > 0 ? `, ${b.count_week} this week` : ""})`;
}

export function buildRecap(week, items, escalations = {}) {
  const subject = `Weekly driver coaching recap — week of ${fmtDay(week)}`;
  const coached = items.filter((i) => i.status === "coached").length;
  const lines = [
    "Hi team,",
    "",
    "These are the drivers under 80 on the 60-day safety score (drivers still in their 14-day grace period are excluded), lowest score first — please coach in this order. Log what you did in CLG OS under Drivers → Coaching (Coached / Needs follow-up / Not yet, plus a short note).",
    "",
    `${items.length} driver${items.length === 1 ? "" : "s"} under 80 · ${coached} coached so far`,
    "",
  ];
  const esc = items.filter((i) => escalations[i.driver_id]?.escalate);
  if (esc.length) {
    lines.push(`ESCALATE (${esc.length}) — on the list 3+ weeks without improving:`);
    esc.forEach((i) => {
      const e = escalations[i.driver_id];
      lines.push(`- ${i.driver_name}: ${e.reason}. Accountability: ${e.acc_stage ?? "no record"}. ${e.next_step}.`);
    });
    lines.push("");
  }
  items.forEach((i, idx) => {
    const chg = scoreChange(i);
    const trend = chg === null ? "no score last week" : chg === 0 ? "unchanged vs last week" : `${chg > 0 ? "up" : "down"} ${Math.abs(chg).toFixed(1).replace(/\.0$/, "")} vs last week`;
    lines.push(`${idx + 1}. ${i.driver_name} — ${num(i.overall_score)} (${trend}; week ${i.weeks_on_list} on the list)`);
    lines.push(`   Scores: Safety ${num(i.safety_score)} · HOS/DVIR ${num(i.hos_score)} · Speeding ${num(i.speeding_score)}`);
    const focus = (i.focus ?? []).filter((b) => b.category !== "Speeding" || b.points > 0 || b.count_60d > 0).slice(0, 4);
    if (focus.length) lines.push(`   Coach on: ${focus.map(behaviorLine).join("; ")}`);
    const fresh = (i.focus ?? []).filter((b) => b.is_new);
    if (fresh.length) lines.push(`   NEW this week: ${fresh.map((b) => `${b.behavior} (${b.count_week})`).join("; ")}`);
    if (i.missing_dvirs_60d > 0) lines.push(`   Missing DVIRs (60 days): ${i.missing_dvirs_60d}`);
    if (i.prior_status && i.prior_status !== "open") lines.push(`   Last week: ${STATUS_LABEL[i.prior_status]}${i.prior_notes ? ` — ${i.prior_notes}` : ""}`);
    else if (i.weeks_on_list > 1) lines.push("   Last week: not logged");
    lines.push("");
  });
  lines.push("Thanks,");
  return { subject, body: lines.join("\n") };
}
