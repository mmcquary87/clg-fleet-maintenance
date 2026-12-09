import { useState } from "react";
import { StatusPill, Table } from "../../ds";
import { useDispatchPressure } from "../../hooks/useDispatch";
import { Chip, Loading, PageShell, LoadError, fmtET, fmtDay } from "./dispatchShared";

// Dispatch > Pressure: where the fleet is short of trucks, by market and day. Worst heat first.
// Read-only: flagging loads Important in Alvys is a later phase (needs a confirmed write path).
export default function DispatchPressureView() {
  const { rows, loading, error } = useDispatchPressure();
  const [showOther, setShowOther] = useState(false);

  if (loading) return <Loading label="Checking market pressure…" />;

  const watch = rows.filter((r) => r.is_watch);
  const other = rows.filter((r) => !r.is_watch);
  const shown = (showOther ? rows : watch)
    .slice()
    .sort((a, b) => b.heat - a.heat || (a.day < b.day ? -1 : a.day > b.day ? 1 : 0) || a.market.localeCompare(b.market));

  const worst = watch.filter((r) => r.gap > 0).sort((a, b) => b.heat - a.heat || (a.day < b.day ? -1 : 1))[0];
  const gaps = watch.filter((r) => r.gap > 0);
  const lede = worst
    ? `Worst gap: short ${worst.gap} ${worst.gap === 1 ? "truck" : "trucks"} out of ${worst.market} on ${fmtDay(worst.day)}. ${gaps.length} market-day${gaps.length === 1 ? "" : "s"} short on the watch list.`
    : "No gaps on the watch list.";

  const columns = [
    { key: "marketCell", label: "Market" },
    { key: "dayCell", label: "Day" },
    { key: "need", label: "Need", align: "right" },
    { key: "have", label: "Have", align: "right" },
    { key: "gapCell", label: "Gap", align: "right" },
    { key: "heatCell", label: "Heat", align: "right" },
    { key: "lbtCell", label: "Oldest LBT (ET)" },
    { key: "riskCell", label: "Scorecard" },
    { key: "replanCell", label: "Could re-plan" },
    { key: "loadsCell", label: "Loads" },
  ];

  const tableRows = shown.map((r) => ({
    marketCell: <span style={{ fontWeight: 600 }}>{r.market}{!r.is_watch ? <span style={{ fontWeight: 400, color: "var(--clg-text-muted)" }}> · other</span> : null}</span>,
    dayCell: fmtDay(r.day),
    need: r.need,
    have: r.have,
    gapCell: r.gap > 0 ? <StatusPill tone={r.urgency >= 2 ? "red" : "yellow"}>−{r.gap}</StatusPill> : <span style={{ color: "var(--clg-text-muted)" }}>0</span>,
    heatCell: r.heat,
    lbtCell: fmtET(r.oldest_lbt),
    riskCell: r.scorecard_risk ? <StatusPill tone="red">At risk</StatusPill> : <span style={{ color: "var(--clg-text-muted)" }}>—</span>,
    replanCell: (r.covered_replannable || r.dispatched_replannable)
      ? (
        <span style={{ fontSize: 12 }} title="Not picked up yet, so a better-fitting driver could still take them. Covered = driver not told; Dispatched = driver already told, needs a call.">
          {r.covered_replannable ? `${r.covered_replannable} covered` : ""}{r.covered_replannable && r.dispatched_replannable ? " · " : ""}{r.dispatched_replannable ? `${r.dispatched_replannable} dispatched` : ""}
        </span>
      )
      : <span style={{ color: "var(--clg-text-muted)" }}>—</span>,
    loadsCell: <span style={{ fontSize: 11.5, color: "var(--clg-text-muted)" }}>{(r.load_numbers ?? []).slice(0, 6).join(", ")}{(r.load_numbers ?? []).length > 6 ? ` +${r.load_numbers.length - 6}` : ""}</span>,
  }));

  return (
    <PageShell
      eyebrow="Dispatch"
      title="Pressure"
      lede="Where am I short, by how many trucks, on which day? Need is uncovered (Open) loads picking up in a market that day; Have is drivers projected empty within the supply radius by the end of the day."
    >
      <LoadError error={error} what="market pressure" />
      <div style={{ marginTop: 14, fontSize: 14, fontWeight: 600, color: "var(--clg-navy)" }}>{lede}</div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "16px 0 12px" }}>
        <Chip active={!showOther} onClick={() => setShowOther(false)}>Watch list ({watch.length})</Chip>
        <Chip active={showOther} onClick={() => setShowOther(true)}>Include other markets ({other.length})</Chip>
      </div>

      {shown.length === 0 && !error ? (
        <div style={{ padding: 24, color: "var(--clg-text-muted)", fontSize: 13 }}>No open loads to cover in the planning window.</div>
      ) : (
        <div style={{ overflowX: "auto" }}><Table columns={columns} rows={tableRows} /></div>
      )}

      <div style={{ marginTop: 16, fontSize: 11.5, color: "var(--clg-text-muted)", maxWidth: 820, lineHeight: 1.6 }}>
        Heat = gap × urgency (3 for a load already past its original LBT and inside the 2-business-day scorecard window, 2 for pickup today or tomorrow, 1 later).
        Watch list: Louisville, Lexington, Crossville, McDonough, Palatka and Jax outbound. “Other” markets are open loads picking up elsewhere — mostly outside the CLG fleet’s footprint — so they are hidden by default.
        “Could re-plan” counts Covered loads (driver not told) and Dispatched loads (driver already told, so it needs a call) in that market and day that haven’t been picked up — a better-fitting driver could still take them. They are not counted as need.
        A driver already needed for an earlier day isn’t counted again for a later one. Drivers with no hours clock aren’t counted as supply.
        Louisville yard trailer count isn’t shown yet (it needs the DHL trailer report feed).
      </div>
    </PageShell>
  );
}
