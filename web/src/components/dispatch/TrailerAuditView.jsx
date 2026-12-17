import { Download, RefreshCw } from "lucide-react";
import { Alert, Button, Card, EmptyState, Page, PageHeader, StatusPill, Table } from "../../ds";
import { useTrailerAudit } from "../../hooks/useTrailerAudit";
import { downloadCsv } from "../../lib/exportCsv";

// Dispatch > Trailer audit: Alvys and Samsara side by side. Read-only; flags also become Next moves for dispatch to check.
const fmt = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
const small = { fontSize: 12, color: "var(--clg-text-muted)" };

function Stat({ label, value, note }) {
  return (
    <div style={{ border: "1px solid var(--clg-border, #E1E5EC)", borderRadius: 10, padding: "10px 14px", background: "#fff" }}>
      <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 26, color: "var(--clg-navy)", fontVariantNumeric: "tabular-nums" }}>{value ?? "—"}</div>
      <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)", marginTop: 4 }}>{label}</div>
      {note && <div style={{ ...small, marginTop: 4 }}>{note}</div>}
    </div>
  );
}

export default function TrailerAuditView() {
  const { audit, coverage, loadingAudit, agent, loading, error, reload } = useTrailerAudit();
  const noDH = loadingAudit?.changed_without_drop_hook ?? [];
  const hookSame = loadingAudit?.hook_same_trailer ?? [];
  const moved = loadingAudit?.dropped_but_moved ?? [];
  const counts = loadingAudit?.loading_counts ?? {};
  const same = audit?.same_trailer_after_drop ?? [];
  const gap = audit?.alvys_vs_samsara ?? [];
  const denied = audit?.error === "no_access";
  // Every flag on the page in one file, one row per flag, tagged with the check that raised it.
  const flagRows = denied ? [] : [
    ...same.map((r) => ({ check: "Same trailer after a drop", load: `${r.first_load} → ${r.next_load}`, truck: r.truck, trailer: r.trailer, detail: `Dropped at ${r.drop_place || "—"} (${r.loading}) ${fmt(r.drop_at)} ET`, status: r.next_status })),
    ...gap.map((r) => ({ check: "Alvys vs Samsara", load: r.load, truck: r.truck, trailer: r.alvys_trailer, detail: `${r.gap_miles} mi from the truck; Samsara shows with the truck: ${r.samsara_trailer ? `Trailer ${r.samsara_trailer}` : "no trailer within range"}` })),
    ...noDH.map((r) => ({ check: "Trailer changed with no drop or hook", load: `${r.prev_load} → ${r.load}`, truck: r.truck, trailer: `${r.prev_trailer ?? "?"} → ${r.trailer ?? "none"}`, detail: `Previous ended ${r.prev_end} / this started ${r.start}`, status: r.status })),
    ...hookSame.map((r) => ({ check: "Hook stop, trailer didn't change", load: `${r.prev_load} → ${r.load}`, truck: r.truck, trailer: r.trailer, detail: `Previous ended ${r.prev_end} / this started ${r.start}` })),
    ...moved.map((r) => ({ check: "Dropped trailer isn't where Alvys says", load: r.load, trailer: r.trailer, detail: `Dropped at ${r.drop_place || "—"} (${r.loading}); Samsara shows it ${r.gap_miles} mi away` })),
  ];
  const exportFlags = () => {
    downloadCsv(`trailer-audit-${new Date().toISOString().slice(0, 10)}.csv`, flagRows, [
      { label: "Check", value: (r) => r.check },
      { label: "Load", value: (r) => r.load ?? "" },
      { label: "Truck", value: (r) => r.truck ?? "" },
      { label: "Trailer", value: (r) => r.trailer ?? "" },
      { label: "Detail", value: (r) => r.detail ?? "" },
      { label: "Trip status", value: (r) => r.status ?? "" },
    ]);
  };
  return (
    <Page maxWidth={1100}>
      <PageHeader
        eyebrow="Dispatch"
        title="Trailer audit"
        lede="Alvys and Samsara side by side. Flags a trailer that stays the same after a drop, and a trailer that Samsara shows somewhere other than with its truck. Read-only; each flag also lands in Next moves."
        actions={
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={small}>Agent clg-trailer-audit: {agent?.last_status === "ok" ? "ran" : agent?.last_status ?? "not run"} {agent?.last_run_at ? fmt(agent.last_run_at) + " ET" : ""} · every 20 min</span>
            <Button size="sm" variant="outline" iconLeft={<Download size={14} />} disabled={flagRows.length === 0} onClick={exportFlags}>Export CSV</Button>
            <Button size="sm" variant="secondary" onClick={reload}><RefreshCw size={14} /> Refresh</Button>
          </div>
        }
      />
      {error && <Alert tone="critical" style={{ marginBottom: 10 }}>{error}</Alert>}
      {denied && <Alert tone="critical">You don't have access to the trailer audit.</Alert>}
      {loading && <div style={small}>Loading…</div>}

      {audit && !denied && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10, marginBottom: 16 }}>
            <Stat label="Same trailer after a drop" value={same.length} note={`last ${audit.rules?.lookback_days} days`} />
            <Stat label="Alvys vs Samsara mismatch" value={gap.length} note={`over ${audit.rules?.max_gap_miles} mi from the truck`} />
            <Stat label="Trips checked side by side" value={coverage?.verifiable} note={`of ${coverage?.in_transit ?? "—"} in transit`} />
            <Stat label="Changed with no drop/hook" value={noDH.length} note="CLG trucks, Live to Live" />
            <Stat label="On non-CLG trucks" value={coverage?.not_clg_truck} note="carrier / owner-op / brokered: not in Samsara" />
          </div>

          <Card style={{ marginBottom: 16 }}>
            <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, color: "var(--clg-navy)", marginBottom: 4 }}>Same trailer after a drop</div>
            <div style={{ ...small, marginBottom: 8 }}>The truck's last trip ended at a Drop or Drop&amp;Hook stop and the truck left, yet Alvys lists the same trailer on its next trip.</div>
            {same.length === 0 ? <EmptyState>None in the last {audit.rules?.lookback_days} days. Every drop was followed by a different trailer in Alvys.</EmptyState> : (
              <Table mobile="cards" columns={[
                { key: "truck", label: "Truck", primary: true },
                { key: "trailer", label: "Trailer (Alvys, both trips)" },
                { key: "drop", label: "Dropped at" },
                { key: "loads", label: "Loads" },
                { key: "st", label: "Next trip" },
              ]} rows={same.map((r) => ({ truck: r.truck ?? "—", trailer: r.trailer ?? "—", drop: `${r.drop_place || "—"} (${r.loading}) ${fmt(r.drop_at)}`, loads: `${r.first_load} → ${r.next_load}`, st: <StatusPill tone="neutral">{r.next_status}</StatusPill> }))} />
            )}
          </Card>

          <Card style={{ marginBottom: 16 }}>
            <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, color: "var(--clg-navy)", marginBottom: 4 }}>Alvys vs Samsara</div>
            <div style={{ ...small, marginBottom: 8 }}>In-transit trips where the trailer Alvys assigned is not where the truck is. If another trailer is right next to the truck, it is shown as the likely real one.</div>
            {gap.length === 0 ? <EmptyState>No mismatches among the {coverage?.verifiable ?? 0} trips that can be checked.</EmptyState> : (
              <Table mobile="cards" columns={[
                { key: "load", label: "Load", primary: true },
                { key: "truck", label: "Truck" },
                { key: "alvys", label: "Alvys says" },
                { key: "gap", label: "Samsara: that trailer is" },
                { key: "likely", label: "Samsara shows with the truck" },
              ]} rows={gap.map((r) => ({ load: r.load, truck: r.truck, alvys: `Trailer ${r.alvys_trailer}`, gap: `${r.gap_miles} mi from the truck`, likely: r.samsara_trailer ? `Trailer ${r.samsara_trailer}` : "no trailer within range" }))} />
            )}
          </Card>

          <Card style={{ marginBottom: 16 }}>
            <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, color: "var(--clg-navy)", marginBottom: 4 }}>Loading type: Live / Hook / Drop / Drop&amp;Hook</div>
            <div style={{ ...small, marginBottom: 8 }}>Stops in the last {audit.rules?.lookback_days} days: {Object.entries(counts).map(([k, n]) => `${k} ${n}`).join(" · ") || "none"}. CLG trucks only for the first two checks.</div>
            <div style={{ fontWeight: 600, fontSize: 13.5, margin: "6px 0" }}>Trailer changed with no drop or hook recorded</div>
            {noDH.length === 0 ? <EmptyState>None.</EmptyState> : (
              <Table mobile="cards" columns={[
                { key: "load", label: "Load", primary: true }, { key: "truck", label: "Truck" }, { key: "chg", label: "Trailer change" },
                { key: "types", label: "Previous ended / this started" }, { key: "st", label: "Trip" },
              ]} rows={noDH.map((r) => ({ load: `${r.prev_load} → ${r.load}`, truck: r.truck ?? "—", chg: `${r.prev_trailer ?? "?"} → ${r.trailer ?? "none"}`, types: `${r.prev_end} / ${r.start}`, st: <StatusPill tone="neutral">{r.status}</StatusPill> }))} />
            )}
            <div style={{ fontWeight: 600, fontSize: 13.5, margin: "14px 0 6px" }}>Hook stop, but the trailer didn't change</div>
            {hookSame.length === 0 ? <EmptyState>None.</EmptyState> : (
              <Table mobile="cards" columns={[
                { key: "load", label: "Load", primary: true }, { key: "truck", label: "Truck" }, { key: "trailer", label: "Trailer (both loads)" }, { key: "types", label: "Previous ended / this started" },
              ]} rows={hookSame.map((r) => ({ load: `${r.prev_load} → ${r.load}`, truck: r.truck ?? "—", trailer: r.trailer ?? "—", types: `${r.prev_end} / ${r.start}` }))} />
            )}
            <div style={{ fontWeight: 600, fontSize: 13.5, margin: "14px 0 6px" }}>Dropped trailer isn't where Alvys says (Samsara)</div>
            {moved.length === 0 ? <EmptyState>None in the last {loadingAudit?.rules?.drop_check_hours} hours.</EmptyState> : (
              <Table mobile="cards" columns={[
                { key: "load", label: "Load", primary: true }, { key: "trailer", label: "Trailer" }, { key: "drop", label: "Dropped at" }, { key: "gap", label: "Samsara shows it" },
              ]} rows={moved.map((r) => ({ load: r.load, trailer: r.trailer, drop: `${r.drop_place || "—"} (${r.loading})`, gap: `${r.gap_miles} mi away` }))} />
            )}
          </Card>

          <Card>
            <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, color: "var(--clg-navy)", marginBottom: 4 }}>What the audit can and can't see</div>
            <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>
              Of {coverage?.in_transit ?? "—"} trips in transit: {coverage?.not_clg_truck ?? "—"} are on trucks that aren't CLG units, so Samsara can't confirm them;
              {" "}{coverage?.clg_trucks ?? "—"} are on CLG trucks, and {coverage?.verifiable ?? "—"} of those have a fresh position for both truck and trailer.
              {(coverage?.trailer_no_gps ?? 0) > 0 && <> Trailers with no fresh Samsara position: {(coverage.trailers_missing_gps ?? []).join(", ") || "—"}.</>}
              {(coverage?.no_trailer_in_alvys ?? 0) > 0 && <> {coverage.no_trailer_in_alvys} trip(s) on CLG trucks have no trailer in Alvys.</>}
            </div>
            <div style={{ ...small, marginTop: 8 }}>Alvys data as of {fmt(audit.alvys_as_of)} ET · thresholds are Dispatch rules (starting values, not yet confirmed): {audit.rules?.max_gap_miles} mi gap, {audit.rules?.near_miles} mi "next to the truck", positions newer than {audit.rules?.fresh_minutes} min.</div>
          </Card>
        </>
      )}
    </Page>
  );
}
