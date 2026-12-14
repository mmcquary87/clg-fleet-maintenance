import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Alert, Button, Card, Eyebrow, StatusPill } from "../../ds";
import { supabase } from "../../lib/supabaseClient";

// Settings -> System health (admins). One line per scheduled job (Alvys / Samsara syncs, audits, briefs): when it last worked,
// its last error, failures in 24 h. Status comes from system_health() in the database; a failing or stale job also opens an
// internal Next move (and a Teams post once the webhook secret is set), and closes it again when the job recovers.
const TONE = {
  failing: { tone: "red", label: "Failing" },
  stale: { tone: "yellow", label: "Stale" },
  waiting: { tone: "neutral", label: "Waiting for first run" },
  paused: { tone: "neutral", label: "Paused" },
  ok: { tone: "green", label: "OK" },
};
const RED = "var(--clg-status-critical)";
const small = { fontSize: 12, color: "var(--clg-text-muted)" };
const ago = (iso) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
};

export default function SystemHealthPanel() {
  const [jobs, setJobs] = useState([]);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(null);
  const [runs, setRuns] = useState([]);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error: err } = await supabase.rpc("system_health");
    setError(err ? err.message : null);
    setJobs(data ?? []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const toggle = async (job) => {
    if (open === job) { setOpen(null); return; }
    setOpen(job);
    setRuns([]);
    const { data } = await supabase.rpc("system_health_runs", { p_job: job });
    setRuns(data ?? []);
  };

  const bad = jobs.filter((j) => j.health === "failing" || j.health === "stale");
  const shown = showAll ? jobs : jobs.filter((j) => j.health !== "ok");

  return (
    <Card>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div>
          <Eyebrow tone="brand">System health</Eyebrow>
          <p style={{ ...small, margin: "4px 0 10px", maxWidth: 680 }}>
            Every scheduled sync and audit, and whether it is actually working. A failing or stale job also opens an internal item in Dispatch → Next moves (and posts to Teams once the Teams webhook is set up).
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={load} disabled={loading}><RefreshCw size={14} /> Refresh</Button>
      </div>
      {error && <Alert tone="critical" style={{ marginBottom: 10 }}>{error}</Alert>}
      {!loading && !error && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          {["failing", "stale", "waiting", "ok"].map((h) => {
            const n = jobs.filter((j) => j.health === h).length;
            return <StatusPill key={h} tone={TONE[h].tone}>{TONE[h].label}: {n}</StatusPill>;
          })}
        </div>
      )}
      {!loading && !error && bad.length === 0 && <div style={{ ...small, marginBottom: 8 }}>All syncs are working.</div>}
      {shown.length > 0 && (
        <div style={{ border: "1px solid var(--clg-border-subtle)", borderRadius: 8, overflow: "hidden" }}>
          {shown.map((j) => {
            const t = TONE[j.health] ?? TONE.waiting;
            return (
              <div key={j.job} style={{ borderTop: "1px solid var(--clg-border-subtle)" }}>
                <button type="button" onClick={() => toggle(j.job)} aria-expanded={open === j.job}
                  style={{ all: "unset", cursor: "pointer", display: "grid", gridTemplateColumns: "minmax(160px, 1.4fr) 110px 1fr 1fr", gap: 10, alignItems: "center", padding: "8px 12px", width: "100%", boxSizing: "border-box" }}>
                  <span style={{ fontWeight: 600, fontSize: 13 }}>{j.label}</span>
                  <StatusPill tone={t.tone} style={{ justifySelf: "start" }}>{t.label}</StatusPill>
                  <span style={small}>Last worked {ago(j.last_ok)}</span>
                  <span style={{ ...small, color: j.failures_24h ? RED : small.color }}>{j.failures_24h} of {j.runs_24h} failed (24 h)</span>
                </button>
                {open === j.job && (
                  <div style={{ padding: "4px 12px 10px", background: "var(--clg-surface-subtle)" }}>
                    <div style={small}>Schedule (UTC): <code>{j.schedule}</code> · expected to succeed at least every {j.max_age}{j.alerts_on ? "" : " · no alerts"}</div>
                    {j.last_error && <div style={{ ...small, color: RED, marginTop: 4 }}>Last error {ago(j.last_error_at)}: {j.last_error}</div>}
                    {runs.length > 0 && (
                      <div style={{ marginTop: 6 }}>
                        {runs.slice(0, 10).map((r) => (
                          <div key={r.id} style={{ ...small, display: "flex", gap: 10 }}>
                            <span style={{ minWidth: 90 }}>{ago(r.started_at)}</span>
                            <span style={{ minWidth: 60, fontWeight: 600, color: r.ok === false ? RED : undefined }}>{r.finished_at ? (r.ok ? "OK" : r.ok === false ? "Failed" : "Unknown") : "Running"}</span>
                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.error ?? r.summary ?? ""}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <div style={{ marginTop: 8 }}>
        <button type="button" onClick={() => setShowAll((v) => !v)} style={{ all: "unset", cursor: "pointer", fontSize: 12, color: "var(--clg-royal)", fontWeight: 600 }}>
          {showAll ? "Show only problems" : `Show all ${jobs.length} jobs`}
        </button>
      </div>
    </Card>
  );
}
