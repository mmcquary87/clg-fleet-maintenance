import { useMemo, useState } from "react";
import { Check, Copy, Flag, RefreshCw, Loader2 } from "lucide-react";
import { Alert, Button, Card, EmptyState, FilterChip, Page, PageHeader, StatusPill, Table, Badge } from "../../ds";
import { useCoaching } from "../../hooks/useCoaching";
import { STATUS_LABEL, buildRecap, scoreChange } from "./coachingRecap";

const STATUS_TONE = { open: "pending", coached: "green", follow_up: "yellow", not_yet: "red" };
const SCORE_TONE = (n) => (n >= 60 ? "var(--clg-navy)" : "var(--clg-ruby)");
const fmt = (n) => (n === null || n === undefined ? "—" : Number(n).toFixed(1).replace(/\.0$/, ""));
const fmtWeek = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

function ScoreChange({ item }) {
  const chg = scoreChange(item);
  if (chg === null) return <span style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>no score last week</span>;
  if (chg === 0) return <span style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>unchanged vs last week</span>;
  const up = chg > 0;
  return (
    <span style={{ fontSize: 12, fontWeight: 600, color: up ? "#1F7A4D" : "var(--clg-ruby)" }}>
      {up ? "▲" : "▼"} {Math.abs(chg).toFixed(1).replace(/\.0$/, "")} vs last week
    </span>
  );
}

function CategoryScores({ item }) {
  const cats = [
    { key: "safety", label: "Safety events", v: item.safety_score },
    { key: "hos", label: "HOS & DVIR", v: item.hos_score },
    { key: "speeding", label: "Speeding", v: item.speeding_score },
  ];
  const lowest = Math.min(...cats.map((c) => Number(c.v ?? 100)));
  return (
    <div style={{ display: "flex", gap: 18, flexWrap: "wrap" }}>
      {cats.map((c) => {
        const worst = Number(c.v ?? 100) === lowest;
        return (
          <div key={c.key}>
            <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>{c.label}</div>
            <div style={{ fontSize: 17, fontWeight: 700, color: worst ? "var(--clg-ruby)" : "var(--clg-navy)" }}>
              {fmt(c.v)}{worst && <span style={{ fontSize: 10.5, fontWeight: 600, marginLeft: 6 }}>biggest drag</span>}
            </div>
          </div>
        );
      })}
      <div>
        <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>Missing DVIRs (60 d)</div>
        <div style={{ fontSize: 17, fontWeight: 700, color: item.missing_dvirs_60d > 0 ? "var(--clg-ruby)" : "var(--clg-navy)" }}>{item.missing_dvirs_60d}</div>
      </div>
    </div>
  );
}

// Safety Inbox behaviors only: how many of the events behind it are marked Coached in Samsara (synced every 15 min).
// Other behaviors (speeding, HOS, DVIRs) are never marked here -- the person logs those.
function SamsaraCoached({ s }) {
  if (!s || !s.total) return null;
  const all = s.coached >= s.total;
  return (
    <span style={{ display: "block", marginTop: 3 }}>
      <StatusPill tone={all ? "green" : s.coached ? "yellow" : "neutral"}>
        {all ? "Coached in Samsara" : `Coached in Samsara ${s.coached} of ${s.total}`}
      </StatusPill>
    </span>
  );
}

function BehaviorTable({ focus, samsaraFor }) {
  const columns = [
    { key: "behavior", label: "Behavior", primary: true },
    { key: "n60", label: "60 days", align: "right" },
    { key: "nw", label: "This week", align: "right" },
    { key: "np", label: "Last week", align: "right" },
  ];
  const rows = (focus ?? []).map((b) => ({
    behavior: (
      <span>
        {b.behavior}
        <span style={{ display: "block", fontSize: 11, color: "var(--clg-text-muted)" }}>{b.category}</span>
        {b.is_new && <span style={{ marginLeft: 0 }}><StatusPill tone="red">NEW this week</StatusPill></span>}
        {b.category === "Safety events" && <SamsaraCoached s={samsaraFor?.(b.behavior)} />}
      </span>
    ),
    n60: Number(b.count_60d).toLocaleString(),
    nw: Number(b.count_week).toLocaleString(),
    np: Number(b.count_prior_week).toLocaleString(),
  }));
  if (rows.length === 0) return <EmptyState padding="12px 0">No scored behaviors in the last 60 days.</EmptyState>;
  return <Table mobile="cards" columns={columns} rows={rows} />;
}

// Accountability standing + escalation (3+ weeks on the list without improving). Advice only: nothing is logged for you.
function EscalationLine({ esc }) {
  if (!esc) return null;
  const fmt = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const acc = esc.acc_stage
    ? `${esc.acc_stage} · ${Number(esc.acc_active_points)} active point${Number(esc.acc_active_points) === 1 ? "" : "s"}`
    : "no active Accountability record";
  const last = esc.acc_last_incident ? ` · last incident ${fmt(esc.acc_last_incident)}${esc.acc_last_infraction ? ` (${esc.acc_last_infraction})` : ""}` : "";
  return (
    <div style={{ marginTop: 8, fontSize: 12.5, color: "var(--clg-text-body)", ...(esc.escalate ? { borderLeft: "3px solid var(--clg-ruby)", paddingLeft: 10 } : {}) }}>
      {esc.escalate && <div style={{ fontWeight: 700, color: "var(--clg-ruby)" }}>Escalate: {esc.reason}</div>}
      <div><strong>Accountability:</strong> {acc}{last}</div>
      {esc.escalate && <div><strong>Suggested:</strong> {esc.next_step}</div>}
    </div>
  );
}

function DriverCard({ item, onSave, samsara, esc }) {
  const [notes, setNotes] = useState(item.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState(null);
  const dirty = notes !== (item.notes ?? "");

  const save = async (patch) => {
    setSaving(true); setErr(null);
    const msg = await onSave(item.id, patch);
    setSaving(false);
    if (msg) setErr(msg);
  };

  return (
    <Card padding={20} style={{ marginTop: 14 }} data-testid="coaching-card">
      <div style={{ display: "flex", alignItems: "flex-start", gap: 14, flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <Badge tone="neutral">#{item.rank}</Badge>
            <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 18, color: "var(--clg-navy)" }}>{item.driver_name}</span>
            <StatusPill tone={STATUS_TONE[item.status] ?? "pending"}>{STATUS_LABEL[item.status] ?? item.status}</StatusPill>
            {item.weeks_on_list > 1 && <StatusPill tone="yellow">Week {item.weeks_on_list} on the list</StatusPill>}
            {esc?.escalate && <StatusPill tone="red">Escalate</StatusPill>}
          </div>
          <div style={{ marginTop: 6 }}><ScoreChange item={item} /></div>
          <EscalationLine esc={esc} />
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 34, lineHeight: 1, color: SCORE_TONE(item.overall_score) }}>{fmt(item.overall_score)}</div>
          <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-muted)", marginTop: 4 }}>60-day score</div>
        </div>
      </div>

      <div style={{ marginTop: 14 }}><CategoryScores item={item} /></div>

      <div style={{ marginTop: 14 }}>
        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-brand)", marginBottom: 4 }}>What to coach — biggest impact first</div>
        <BehaviorTable focus={item.focus} samsaraFor={(behavior) => samsara?.[`${item.driver_id}|${behavior}`]} />
      </div>

      {item.prior_status && item.prior_status !== "open" && (
        <div style={{ marginTop: 10, fontSize: 12.5, color: "var(--clg-text-body)" }}>
          <strong>Last week:</strong> {STATUS_LABEL[item.prior_status]}{item.prior_notes ? ` — ${item.prior_notes}` : ""}
        </div>
      )}
      {item.weeks_on_list > 1 && (!item.prior_status || item.prior_status === "open") && (
        <div style={{ marginTop: 10, fontSize: 12.5, color: "var(--clg-ruby)" }}>Last week: no coaching was logged.</div>
      )}

      <div style={{ marginTop: 14, borderTop: "1px solid var(--clg-border-subtle)", paddingTop: 14 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-brand)" }}>Coaching log</span>
          <Button size="sm" variant={item.status === "coached" ? "primary" : "outline"} iconLeft={<Check size={14} />} disabled={saving} onClick={() => save({ status: "coached" })}>Coached</Button>
          <Button size="sm" variant={item.status === "follow_up" ? "primary" : "outline"} iconLeft={<Flag size={14} />} disabled={saving} onClick={() => save({ status: "follow_up" })}>Needs follow-up</Button>
          <Button size="sm" variant={item.status === "not_yet" ? "primary" : "outline"} disabled={saving} onClick={() => save({ status: "not_yet" })}>Not yet</Button>
          {item.status !== "open" && <Button size="sm" variant="quiet" disabled={saving} onClick={() => save({ status: "open" })}>Reset</Button>}
        </div>
        <textarea
          value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="What was coached, how it went, what's next…"
          aria-label={`Coaching note for ${item.driver_name}`}
          style={{ width: "100%", boxSizing: "border-box", marginTop: 10, padding: 10, fontFamily: "var(--clg-font-body)", fontSize: 13, border: "1px solid var(--clg-border-default)", borderRadius: "var(--clg-radius-sm)", resize: "vertical" }}
        />
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 6, flexWrap: "wrap" }}>
          <Button size="sm" variant="outline" disabled={!dirty || saving} onClick={() => save({ notes: notes.trim() || null })}>Save note</Button>
          {item.updated_by && <span style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>Last updated by {item.updated_by} · {fmtWhen(item.updated_at)}</span>}
          {err && <span style={{ fontSize: 12, color: "var(--clg-ruby)" }}>{err}</span>}
        </div>
      </div>
    </Card>
  );
}

// Drivers > Coaching: the weekly recap of drivers under 80 (60-day overall score, grace-period drivers excluded),
// lowest first, with the behaviors behind each score and a log of what coaching was done.
export default function CoachingView({ isAdmin }) {
  const { weeks, week, items, samsara, escalations, loading, error, generating, selectWeek, saveLog, generate } = useCoaching();
  const [filter, setFilter] = useState("all");
  const [showDraft, setShowDraft] = useState(false);
  const [copied, setCopied] = useState(false);
  const [genError, setGenError] = useState(null);

  const counts = useMemo(() => ({
    all: items.length,
    open: items.filter((i) => i.status === "open").length,
    coached: items.filter((i) => i.status === "coached").length,
    follow_up: items.filter((i) => i.status === "follow_up").length,
    not_yet: items.filter((i) => i.status === "not_yet").length,
    escalate: items.filter((i) => escalations[i.driver_id]?.escalate).length,
  }), [items, escalations]);
  const shown = filter === "all" ? items
    : filter === "escalate" ? items.filter((i) => escalations[i.driver_id]?.escalate)
      : items.filter((i) => i.status === filter);
  const recap = useMemo(() => (week ? buildRecap(week, items, escalations) : null), [week, items, escalations]);

  const copy = async () => {
    try { await navigator.clipboard.writeText(`Subject: ${recap.subject}\n\n${recap.body}`); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked */ }
  };
  const onGenerate = async () => { setGenError(null); const msg = await generate(); if (msg) setGenError(msg); };

  return (
    <Page maxWidth={1100}>
      <PageHeader
        eyebrow="Drivers"
        title="Weekly coaching recap"
        lede="Drivers under 80 on the 60-day overall score, lowest first, with what is driving each score and the behaviors that are new this week. Drivers still in their 14-day grace period are excluded. Safety Inbox behaviors show how many of their events are marked Coached in Samsara (synced every 15 minutes); speeding, HOS and DVIR behaviors are logged here by you. Log what was coached so it carries into next week."
        actions={isAdmin ? (
          <Button size="sm" variant="outline" iconLeft={generating ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} disabled={generating} onClick={onGenerate}>
            {generating ? "Refreshing…" : "Refresh this week’s recap"}
          </Button>
        ) : null}
      />

      {error && <Alert tone="critical" title="Couldn’t load the recap" style={{ marginBottom: 14 }}>{error}</Alert>}
      {genError && <Alert tone="critical" title="Couldn’t refresh the recap" style={{ marginBottom: 14 }} onDismiss={() => setGenError(null)}>{genError}</Alert>}

      {loading ? (
        <EmptyState><Loader2 size={16} className="spin" /> Loading the recap…</EmptyState>
      ) : !week ? (
        <Card padding={24}>
          <EmptyState>No recap yet. It is generated every Monday at 8:00 AM Eastern{isAdmin ? ", or you can refresh it now above" : ""}.</EmptyState>
        </Card>
      ) : (
        <>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
            {weeks.slice(0, 8).map((w) => (
              <FilterChip key={w} active={w === week} onClick={() => selectWeek(w)}>Week of {fmtWeek(w)}</FilterChip>
            ))}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 14 }}>
            {[
              ["Under 80", counts.all, "var(--clg-navy)"],
              ["Escalate", counts.escalate, counts.escalate > 0 ? "var(--clg-ruby)" : "var(--clg-navy)"],
              ["Coached", counts.coached, "#1F7A4D"],
              ["Needs follow-up", counts.follow_up, "#9A6B1E"],
              ["Not yet / no log", counts.open + counts.not_yet, counts.open + counts.not_yet > 0 ? "var(--clg-ruby)" : "var(--clg-navy)"],
            ].map(([label, value, color]) => (
              <Card key={label} padding={16}>
                <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 30, lineHeight: 1, color }}>{value}</div>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-muted)", marginTop: 6 }}>{label}</div>
              </Card>
            ))}
          </div>

          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 16 }}>
            <Button size="sm" variant={showDraft ? "primary" : "outline"} onClick={() => setShowDraft((v) => !v)}>{showDraft ? "Hide email draft" : "Show email draft"}</Button>
            {showDraft && <Button size="sm" variant="outline" iconLeft={<Copy size={14} />} onClick={copy}>{copied ? "Copied" : "Copy draft"}</Button>}
            <span style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>The Monday email to Ashlee, Kelley and Debbie. Review it here; it isn’t sent automatically.</span>
          </div>
          {showDraft && recap && (
            <Card padding={16} tone="subtle" style={{ marginTop: 10 }}>
              <div style={{ fontSize: 12, color: "var(--clg-text-muted)", marginBottom: 6 }}>Subject: <strong>{recap.subject}</strong></div>
              <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "var(--clg-font-body)", fontSize: 12.5, lineHeight: 1.55, color: "var(--clg-text-body)" }}>{recap.body}</pre>
            </Card>
          )}

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "18px 0 0" }}>
            <FilterChip active={filter === "all"} onClick={() => setFilter("all")}>All ({counts.all})</FilterChip>
            <FilterChip active={filter === "escalate"} onClick={() => setFilter("escalate")}>Escalate ({counts.escalate})</FilterChip>
            <FilterChip active={filter === "open"} onClick={() => setFilter("open")}>Not logged ({counts.open})</FilterChip>
            <FilterChip active={filter === "coached"} onClick={() => setFilter("coached")}>Coached ({counts.coached})</FilterChip>
            <FilterChip active={filter === "follow_up"} onClick={() => setFilter("follow_up")}>Needs follow-up ({counts.follow_up})</FilterChip>
            <FilterChip active={filter === "not_yet"} onClick={() => setFilter("not_yet")}>Not yet ({counts.not_yet})</FilterChip>
          </div>

          {shown.length === 0 ? (
            <EmptyState padding={24}>{items.length === 0 ? "No drivers are under 80 this week." : "No drivers in this filter."}</EmptyState>
          ) : shown.map((i) => <DriverCard key={i.id} item={i} onSave={saveLog} samsara={samsara} esc={escalations[i.driver_id]} />)}

          <div style={{ marginTop: 20, fontSize: 11.5, color: "var(--clg-text-muted)", maxWidth: 820, lineHeight: 1.6 }}>
            Scores are the Safety Scorecard’s overall score over the last 60 days (a driver with no recent driving data or still in the 14-day grace period has no score and isn’t listed).
            Behaviors are listed by how much they pull the score down: the category with the lowest score first, then the most points. “This week” is the last 7 days and “Last week” the 7 days before; NEW means it happened this week but not last week.
            Missing DVIRs count toward the HOS &amp; DVIR score. Light speeding (1–6 mph over) is tallied but carries no points of its own.
          </div>
        </>
      )}
    </Page>
  );
}
