import { Download } from "lucide-react";
import { Button, StatusPill, Table } from "../../ds";
import { useDispatchHygiene } from "../../hooks/useDispatch";
import { Loading, PageShell, LoadError, fmtET } from "./dispatchShared";
import { downloadCsv } from "../../lib/exportCsv";

const SECTIONS = [
  { type: "scorecard_risk", title: "Scorecard risk", tone: "red", blurb: "Past original LBT and not picked up. One business day or less left of the 2-day grace, or already on the customer's scorecard." },
  { type: "missing_appointment", title: "Missing appointments", tone: "yellow", blurb: "Deliveries set to 23:59 — no appointment yet." },
  { type: "unconfirmed_01", title: "Unconfirmed :01 times", tone: "yellow", blurb: "Times ending in :01 are ideal times, not confirmed with the facility." },
  { type: "stacked_load", title: "Stacked loads", tone: "yellow", blurb: "An inbound delivery window that overlaps the same driver's next pickup window." },
];

const COLUMNS = [
  { key: "loadCell", label: "Load" },
  { key: "customer_name", label: "Customer" },
  { key: "statusCell", label: "Status" },
  { key: "driverCell", label: "Driver" },
  { key: "timeCell", label: "Time (ET)" },
  { key: "lbtCell", label: "Original LBT (ET)" },
  { key: "detailCell", label: "What's wrong" },
];

// Dispatch > Board cleanup: the board-hygiene list. Informational — every change still needs planner
// approval and nothing here edits Alvys.
export default function DispatchCleanupView() {
  const { rows, loading, error } = useDispatchHygiene();
  if (loading) return <Loading label="Checking the board…" />;

  const counts = SECTIONS.map((s) => ({ ...s, n: rows.filter((r) => r.issue_type === s.type).length }));
  const lede = rows.length === 0
    ? "The board is clean."
    : counts.filter((c) => c.n > 0).map((c) => `${c.n} ${c.title.toLowerCase()}`).join(", ") + ".";

  // Same rows and order as the sections below, tagged with the issue they are listed under.
  const exportRows = SECTIONS.flatMap((s) => rows.filter((r) => r.issue_type === s.type).map((r) => ({ ...r, issueTitle: s.title })));
  const exportIssues = () => {
    downloadCsv(`board-cleanup-${new Date().toISOString().slice(0, 10)}.csv`, exportRows, [
      { label: "Issue", value: (r) => r.issueTitle },
      { label: "Load", value: (r) => r.load_number || "" },
      { label: "Customer", value: (r) => r.customer_name || "" },
      { label: "Status", value: (r) => r.status || "" },
      { label: "Driver", value: (r) => r.driver_name || "Unassigned" },
      { label: "Time (ET)", value: (r) => (r.at_time ? fmtET(r.at_time) : "") },
      { label: "Original LBT (ET)", value: (r) => (r.original_lbt ? fmtET(r.original_lbt) : "") },
      { label: "What's wrong", value: (r) => r.detail || "" },
      { label: "Suggestion", value: (r) => r.suggestion || "" },
    ]);
  };

  return (
    <PageShell
      eyebrow="Dispatch"
      title="Board cleanup"
      lede="Loads in the 7-day window that need attention so original dates are never lost and nothing slips onto a customer scorecard. This list only flags — nothing here changes Alvys."
    >
      <LoadError error={error} what="the board checks" />
      <div style={{ marginTop: 14, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "var(--clg-navy)" }}>{lede}</div>
        <Button size="sm" variant="outline" iconLeft={<Download size={14} />} disabled={exportRows.length === 0} onClick={exportIssues}>Export CSV</Button>
      </div>

      {counts.filter((c) => c.n > 0).map((s) => {
        const items = rows.filter((r) => r.issue_type === s.type);
        const tableRows = items.map((r) => ({
          loadCell: <span style={{ fontWeight: 600 }}>{r.load_number}</span>,
          customer_name: r.customer_name ?? "—",
          statusCell: <StatusPill tone="neutral">{r.status}</StatusPill>,
          driverCell: r.driver_name ?? <span style={{ color: "var(--clg-text-muted)" }}>Unassigned</span>,
          timeCell: fmtET(r.at_time),
          lbtCell: r.original_lbt
            ? fmtET(r.original_lbt)
            : <span style={{ color: "var(--clg-text-muted)" }} title="No move recorded yet — LBT is the current scheduled pickup until the ship date first changes">= pickup time</span>,
          detailCell: (
            <div>
              <div>{r.detail}</div>
              <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginTop: 2 }}>{r.suggestion}</div>
            </div>
          ),
        }));
        return (
          <div key={s.type} style={{ marginTop: 24 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <h3 style={{ fontSize: 16 }}>{s.title}</h3>
              <StatusPill tone={s.tone}>{s.n}</StatusPill>
            </div>
            <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", margin: "2px 0 8px" }}>{s.blurb}</div>
            <div style={{ overflowX: "auto" }}><Table columns={COLUMNS} rows={tableRows} /></div>
          </div>
        );
      })}

      <div style={{ marginTop: 24, fontSize: 11.5, color: "var(--clg-text-muted)", maxWidth: 820, lineHeight: 1.6 }}>
        Not on this list yet: proposed time changes when a load goes open → covered, split-load check-call gaps, and the facility watch-outs (Mendez, St. Mary’s, DHL early-load) — they need data CLG OS doesn’t hold yet.
        Original LBT starts being saved from today, the first time a load’s ship date moves; until then it shows as the current pickup time.
        Crossville and Pfister appointments are never proposed for change.
      </div>
    </PageShell>
  );
}
