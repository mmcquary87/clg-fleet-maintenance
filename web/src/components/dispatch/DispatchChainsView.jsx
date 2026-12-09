import { useState } from "react";
import { Check, Copy, Hammer, Phone, X } from "lucide-react";
import { Alert, Button, Card, StatusPill, Table, FilterChip, EmptyState } from "../../ds";
import { useDispatchChains } from "../../hooks/useDispatchChains";
import { Loading, PageShell, LoadError, fmtET } from "./dispatchShared";

const TIER_TONE = { Flex: "green", Normal: "neutral", Tight: "yellow" };
const STATUS_TONE = { proposed: "yellow", accepted: "green", rejected: "neutral", superseded: "pending" };
const STATUS_LABEL = { proposed: "Needs a decision", accepted: "Accepted", rejected: "Rejected", superseded: "Superseded" };

const money = (n) => (n === null || n === undefined || Number(n) === 0 ? null : "$" + Math.round(Number(n)).toLocaleString());
const mi = (n) => (n === null || n === undefined ? "—" : Math.round(Number(n)).toLocaleString());
const lane = (c, s) => [c, s].filter(Boolean).join(", ") || "—";

// What a planner would key into Alvys by hand: one line per chained driver, loads in order.
function copyText(p) {
  const loads = p.legs.map((l) => `${l.load_number} (${lane(l.pickup_city, l.pickup_state)} → ${lane(l.delivery_city, l.delivery_state)})`).join("  then  ");
  return `${p.driver_name}: ${loads}`;
}

function LegsTable({ legs }) {
  const columns = [
    { key: "seq", label: "#" },
    { key: "load", label: "Load" },
    { key: "lane", label: "Lane" },
    { key: "pickup", label: "Pickup (ET)" },
    { key: "delivery", label: "Delivery (ET)" },
    { key: "dh", label: "DH mi", align: "right" },
    { key: "lm", label: "Loaded mi", align: "right" },
    { key: "rev", label: "Revenue", align: "right" },
    { key: "left", label: "Hrs left", align: "right" },
    { key: "why", label: "Why" },
  ];
  const rows = legs.map((l) => ({
    seq: l.seq,
    load: (
      <span style={{ fontWeight: 600 }}>
        {l.load_number}
        <span style={{ display: "block", fontWeight: 400, fontSize: 11, color: "var(--clg-text-muted)" }}>{l.customer_name ?? ""}</span>
      </span>
    ),
    lane: `${lane(l.pickup_city, l.pickup_state)} → ${lane(l.delivery_city, l.delivery_state)}`,
    pickup: fmtET(l.pickup_at),
    delivery: fmtET(l.delivery_at),
    dh: mi(l.deadhead_miles),
    lm: mi(l.loaded_miles),
    rev: money(l.revenue) ?? <span style={{ color: "var(--clg-text-muted)" }} title="No customer rate in Alvys for this load yet">rate n/a</span>,
    left: l.hours_left === null || l.hours_left === undefined ? "—" : Number(l.hours_left).toFixed(1),
    why: (
      <span style={{ fontSize: 12 }}>
        {l.is_connector && (
          <span style={{ display: "inline-flex", alignItems: "center", marginRight: 6 }}>
            <StatusPill tone="yellow">CapLog connector</StatusPill>
          </span>
        )}
        {l.replan_from_driver && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--clg-ruby)", fontWeight: 600, marginRight: 6 }}>
            <Phone size={12} /> {l.load_status === "Dispatched" ? "Already dispatched — call the driver" : "Re-plan"}
          </span>
        )}
        {l.why}
      </span>
    ),
  }));
  return <div style={{ overflowX: "auto" }}><Table columns={columns} rows={rows} /></div>;
}

function ProposalCard({ p, onDecide, busy }) {
  const [copied, setCopied] = useState(false);
  const replans = p.legs.filter((l) => l.replan_from_driver);
  const rate = money(p.total_revenue) && Number(p.total_miles) > 0 ? `$${Number(p.rev_per_mile).toFixed(2)}/mi` : null;

  const copy = async () => {
    try { await navigator.clipboard.writeText(copyText(p)); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard blocked */ }
  };

  return (
    <Card padding={20} style={{ marginTop: 14 }} data-testid="chain-card">
      <div style={{ display: "flex", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 260 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 17, color: "var(--clg-navy)" }}>{p.driver_name}</span>
            <StatusPill tone={TIER_TONE[p.tier] ?? "neutral"}>{p.tier}</StatusPill>
            <StatusPill tone={STATUS_TONE[p.status] ?? "neutral"}>{STATUS_LABEL[p.status] ?? p.status}</StatusPill>
          </div>
          <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginTop: 4 }}>
            Empty at {p.empty_point ?? "—"} · {fmtET(p.empty_time)} · {p.hours_at_empty !== null ? `${Number(p.hours_at_empty).toFixed(1)} hrs available` : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: 22, fontSize: 12.5 }}>
          <Stat label="Loads" value={p.legs.length} />
          <Stat label="Revenue" value={money(p.total_revenue) ?? "n/a"} />
          <Stat label="Total mi" value={mi(p.total_miles)} />
          <Stat label="Rate" value={rate ?? "n/a"} />
          <Stat label="Deadhead" value={`${mi(p.total_deadhead)} mi`} />
        </div>
      </div>

      <div style={{ marginTop: 12 }}><LegsTable legs={p.legs} /></div>

      {replans.length > 0 && (
        <div style={{ marginTop: 10, fontSize: 12, color: "var(--clg-text-body)" }}>
          <strong>Re-plan:</strong>{" "}
          {replans.map((l) => `${l.load_number} is currently with ${l.replan_from_driver}`).join("; ")}.
          {replans.some((l) => l.load_status === "Dispatched") ? " Dispatched means that driver was already told — call them before changing anything." : ""}
        </div>
      )}
      <div style={{ marginTop: 8, fontSize: 12, color: "var(--clg-text-muted)" }}>
        Chain ends at {p.ends_at ?? "—"} · stopped because: {p.wall_reason ?? "—"}
        {p.gap_lane ? <> · <span style={{ color: "var(--clg-ruby)", fontWeight: 600 }}>Gap lane:</span> {p.gap_lane}</> : null}
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 14 }}>
        {p.status === "proposed" && (
          <>
            <Button size="sm" iconLeft={<Check size={14} />} disabled={busy} onClick={() => onDecide(p.id, "accepted")}>Accept</Button>
            <Button size="sm" variant="outline" iconLeft={<X size={14} />} disabled={busy} onClick={() => onDecide(p.id, "rejected")}>Reject</Button>
          </>
        )}
        <Button size="sm" variant="quiet" iconLeft={<Copy size={14} />} onClick={copy}>{copied ? "Copied" : "Copy for Alvys"}</Button>
        {p.decided_by && p.status !== "proposed" && (
          <span style={{ fontSize: 12, color: "var(--clg-text-muted)" }}>
            {STATUS_LABEL[p.status]} by {p.decided_by} · {fmtET(p.decided_at)}
          </span>
        )}
      </div>
    </Card>
  );
}

function Stat({ label, value }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>{label}</div>
      <div style={{ fontSize: 15, fontWeight: 600, color: "var(--clg-navy)" }}>{value}</div>
    </div>
  );
}

// Dispatch > Chains: each driver's next 2-4 loads, proposed by dispatch-build-chains. RECORD-ONLY --
// Accept saves the decision in CLG OS; nothing is written to Alvys and no driver or customer is contacted.
export default function DispatchChainsView() {
  const { run, proposals, loading, building, error, build, decide } = useDispatchChains();
  const [filter, setFilter] = useState("proposed");
  const [actionError, setActionError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [includeCapLog, setIncludeCapLog] = useState(false);

  if (loading) return <Loading label="Loading chains…" />;

  const chained = proposals.filter((p) => p.legs.length > 0);
  const unchained = proposals.filter((p) => p.legs.length === 0 && p.status === "proposed");
  const count = (s) => chained.filter((p) => p.status === s).length;
  const shown = chained.filter((p) => p.status === filter);
  const gaps = proposals.filter((p) => p.gap_lane && p.status === "proposed");

  const onBuild = async () => {
    setActionError(null);
    const msg = await build({ includeCapLog });
    if (msg) setActionError(msg);
  };
  const onDecide = async (id, status) => {
    setActionError(null); setBusy(true);
    const msg = await decide(id, status);
    setBusy(false);
    if (msg) setActionError(msg);
  };

  return (
    <PageShell
      eyebrow="Dispatch"
      title="Chains"
      lede="Each available driver’s next 2–4 loads, built from open and not-yet-picked-up loads inside their hours and miles. Proposals only — you decide."
    >
      <Alert tone="info" title="Record-only" style={{ marginTop: 16 }}>
        Accepting a chain records your decision here. It does not assign anything in Alvys, and no driver or customer is contacted — key the loads into Alvys yourself (use “Copy for Alvys”). Appointment times are never changed.
      </Alert>

      <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", marginTop: 16 }}>
        <Button iconLeft={<Hammer size={14} />} disabled={building} onClick={onBuild}>{building ? "Building…" : run ? "Rebuild chains" : "Build chains"}</Button>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }} title="CapLog freight is hidden everywhere else. With this on, a chain may use one as a connecting load between CLG loads.">
          <input type="checkbox" checked={includeCapLog} onChange={(e) => setIncludeCapLog(e.target.checked)} />
          Include CapLog connecting loads
        </label>
        <span style={{ fontSize: 12.5, color: "var(--clg-text-muted)" }}>
          {run
            ? <>Last built {fmtET(run.run_at)}{run.run_by ? ` by ${run.run_by}` : ""} · {run.drivers_chained} drivers chained · {run.loads_used} loads · {run.gap_lanes} gap lane{run.gap_lanes === 1 ? "" : "s"}. Rebuilding replaces anything still waiting for a decision; accepted chains are kept and their loads stay out of the new run.</>
            : "No chains built yet."}
        </span>
      </div>

      <LoadError error={error} what="chains" />
      {actionError && <Alert tone="critical" title="That didn’t work" style={{ marginTop: 12 }} onDismiss={() => setActionError(null)}>{actionError}</Alert>}

      {run && (
        <>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "18px 0 4px" }}>
            <FilterChip active={filter === "proposed"} onClick={() => setFilter("proposed")}>Needs a decision ({count("proposed")})</FilterChip>
            <FilterChip active={filter === "accepted"} onClick={() => setFilter("accepted")}>Accepted ({count("accepted")})</FilterChip>
            <FilterChip active={filter === "rejected"} onClick={() => setFilter("rejected")}>Rejected ({count("rejected")})</FilterChip>
          </div>

          {shown.length === 0 && !error ? (
            <EmptyState padding={24}>
              {filter === "proposed" ? "Nothing waiting on a decision." : `No ${filter} chains.`}
            </EmptyState>
          ) : shown.map((p) => <ProposalCard key={p.id} p={p} onDecide={onDecide} busy={busy} />)}

          {filter === "proposed" && gaps.length > 0 && (
            <Card padding={20} tone="subtle" style={{ marginTop: 22 }}>
              <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 15, color: "var(--clg-navy)" }}>Gap lanes — no fitting open load</div>
              <div style={{ fontSize: 12, color: "var(--clg-text-muted)", margin: "4px 0 10px" }}>
                Where a driver runs out of loads they can take. These are the lanes to source or broker for (Sourcing comes in a later phase).
              </div>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.7 }}>
                {gaps.map((p) => <li key={p.id}><strong>{p.driver_name}</strong> ({p.tier}) — {p.gap_lane}</li>)}
              </ul>
            </Card>
          )}

          {filter === "proposed" && unchained.length > 0 && (
            <div style={{ marginTop: 18, fontSize: 12, color: "var(--clg-text-muted)" }}>
              No fitting load at all for: {unchained.map((p) => p.driver_name).join(", ")}.
            </div>
          )}
        </>
      )}

      <div style={{ marginTop: 20, fontSize: 11.5, color: "var(--clg-text-muted)", maxWidth: 820, lineHeight: 1.6 }}>
        Chains are built greedily per driver, Flex drivers first, then Normal, then Tight. A load can only appear in one chain. Deadhead is capped, pickup and delivery windows are never moved, and a Dispatched load is offered to a different driver only when that saves enough deadhead (see Rules).
        Score favors covering a short market, loads past their original LBT, and revenue per mile above the floor; it penalizes deadhead, Alabama, late Mendez/AJC arrivals and TN-to-South-FL moves while Louisville is short.
        CapLog freight (Capital Logistics Group customers, e.g. Indiana Sugars) is not CLG’s to move and is hidden everywhere else; with “Include CapLog connecting loads” on, a chain may use at most one as a connector after a CLG load, tagged as such.
        Not built yet: editing a chain (reject and rebuild instead), loaded-trailer and Palatka first-in-first-out preferences, DHL early-load, and the “next best option” conflict rule.
        “Rate n/a” means Alvys has no customer rate on that load yet, so it isn’t counted in revenue.
      </div>
    </PageShell>
  );
}
