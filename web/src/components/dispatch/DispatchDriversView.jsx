import { useState } from "react";
import { Download } from "lucide-react";
import { Button, StatusPill, Table, FilterChip, EmptyState } from "../../ds";
import { useDispatchDrivers, useDispatchRules } from "../../hooks/useDispatch";
import { Loading, PageShell, LoadError, fmtET } from "./dispatchShared";
import { downloadCsv } from "../../lib/exportCsv";

const TIER_TONE = { Flex: "green", Normal: "neutral", Tight: "yellow", Unknown: "pending" };
const TIERS = ["Flex", "Normal", "Tight", "Unknown"];

const fmtNum = (n) => (n === null || n === undefined ? "—" : Math.round(Number(n)).toLocaleString());

// Dispatch > Drivers: who has the hours, how far each can run, ranked Flex first. Read-only --
// it never assigns a load or contacts a driver (spec: "Yellow only").
export default function DispatchDriversView() {
  const { rows, loading, error } = useDispatchDrivers();
  const { rows: rules } = useDispatchRules();
  const [tier, setTier] = useState("all");

  if (loading) return <Loading label="Loading drivers…" />;

  const rule = (key, fallback) => Number(rules.find((r) => r.key === key)?.value_num ?? fallback);
  const needLow = rule("drivers_needed_min", 12);
  const needHigh = rule("drivers_needed_max", 15);
  const flexMin = rule("tier_flex_min_hours", 40);
  const tightMax = rule("tier_tight_max_hours", 15);
  const target = rule("target_loads_per_week", 35);
  const roadFactor = rule("road_distance_factor", 1.2);

  const count = (t) => rows.filter((r) => r.tier === t && !r.on_home_time).length;
  const homeCount = rows.filter((r) => r.on_home_time).length;
  const capable = count("Flex") + count("Normal");
  const first = rows.find((r) => r.tier === "Flex") ?? rows.find((r) => r.tier === "Normal");

  const lede = rows.length === 0
    ? "No driver data."
    : `${count("Flex")} Flex · ${count("Normal")} Normal · ${count("Tight")} Tight${count("Unknown") ? ` · ${count("Unknown")} no hours on file` : ""}${homeCount ? ` · ${homeCount} on home time` : ""}.`
      + (first ? ` Plan ${first.driver_name} first (${first.hours_at_empty} hrs at empty near ${first.empty_point}).` : "");

  // Fleets: drivers in a flatbed fleet only run flatbed freight (Rules: fleet.flatbed_names).
  const flatNames = String(rules.find((x) => x.key === "fleet.flatbed_names")?.value_text ?? "")
    .split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  const isFlat = (r) => !!r.fleet_name && flatNames.includes(String(r.fleet_name).trim().toLowerCase());

  const visible = rows.filter((r) => tier === "all" || r.tier === tier);

  const num1 = (n) => (n === null || n === undefined ? "" : Math.round(Number(n) * 10) / 10);
  const exportDrivers = () => {
    downloadCsv(`dispatch-drivers-${new Date().toISOString().slice(0, 10)}.csv`, visible, [
      { label: "Rank", value: (r) => r.rank_order ?? "" },
      { label: "Driver", value: (r) => r.driver_name || "" },
      { label: "Truck", value: (r) => r.unit_number || "" },
      { label: "Duty status", value: (r) => r.duty_status || "" },
      { label: "Fleet", value: (r) => r.fleet_name || "" },
      { label: "Tier", value: (r) => r.tier || "" },
      { label: "Empty point", value: (r) => r.empty_point || "" },
      { label: "Load", value: (r) => r.load_number || "" },
      { label: "Trip status", value: (r) => r.trip_status || "" },
      { label: "Empty time (ET)", value: (r) => (r.empty_time ? fmtET(r.empty_time) : "") },
      { label: "Hrs avail", value: (r) => num1(r.hours_available) },
      { label: "Hrs at empty", value: (r) => num1(r.hours_at_empty) },
      { label: "Usable mi", value: (r) => (r.usable_miles == null ? "" : Math.round(Number(r.usable_miles))) },
      { label: "Radius", value: (r) => (r.radius_miles == null ? "" : Math.round(Number(r.radius_miles))) },
      { label: "Flags", value: (r) => [...(r.flags ?? []), ...(isFlat(r) ? ["Flatbed only"] : []), ...(r.on_home_time ? ["Home time"] : [])].join("; ") },
    ]);
  };

  const tableRows = visible.map((r) => ({
    rankCell: r.rank_order,
    driverCell: (
      <div>
        <div style={{ fontWeight: 600 }}>{r.driver_name}</div>
        <div style={{ fontSize: 11, color: "var(--clg-text-muted)" }}>
          {r.unit_number ? `Truck ${r.unit_number}` : "No truck"}{r.duty_status ? ` · ${r.duty_status}` : ""}{r.fleet_name ? ` · ${r.fleet_name}` : ""}
        </div>
      </div>
    ),
    tierCell: <StatusPill tone={TIER_TONE[r.tier] ?? "neutral"}>{r.tier}</StatusPill>,
    emptyCell: (
      <div>
        <div>{r.empty_point}</div>
        <div style={{ fontSize: 11, color: "var(--clg-text-muted)" }}>
          {r.load_number ? `Load ${r.load_number}${r.trip_status ? ` · ${r.trip_status}` : ""}` : "No active load — empty now"}
        </div>
      </div>
    ),
    timeCell: fmtET(r.empty_time),
    hoursCell: r.hours_at_empty === null ? "—" : Number(r.hours_at_empty).toFixed(1),
    availCell: r.hours_available === null ? "—" : Number(r.hours_available).toFixed(1),
    usableCell: fmtNum(r.usable_miles),
    radiusCell: fmtNum(r.radius_miles),
    flagsCell: (
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {(r.flags ?? []).map((f) => (
          <StatusPill key={f} tone={f === "Stretch" ? "yellow" : "neutral"}>{f}</StatusPill>
        ))}
        {isFlat(r) && <StatusPill tone="neutral">Flatbed only</StatusPill>}
        {r.on_home_time && <StatusPill tone="neutral">Home time</StatusPill>}
      </div>
    ),
  }));

  const COLUMNS = [
    { key: "rankCell", label: "#" },
    { key: "driverCell", label: "Driver" },
    { key: "tierCell", label: "Tier" },
    { key: "emptyCell", label: "Empty point" },
    { key: "timeCell", label: "Empty time (ET)" },
    { key: "availCell", label: "Hrs avail", align: "right" },
    { key: "hoursCell", label: "Hrs at empty", align: "right" },
    { key: "usableCell", label: "Usable mi", align: "right" },
    { key: "radiusCell", label: "Radius", align: "right" },
    { key: "flagsCell", label: "Flags" },
  ];

  return (
    <PageShell
      eyebrow="Dispatch"
      title="Drivers"
      lede="Who has the hours, and how far they can run once empty — ranked Flex first so the most flexible drivers are planned first. A proposal screen only: nothing here assigns a load or contacts a driver."
    >
      <LoadError error={error} what="driver capacity" />

      <div style={{ marginTop: 14, fontSize: 14, fontWeight: 600, color: "var(--clg-navy)" }}>{lede}</div>
      <div style={{ marginTop: 4, fontSize: 12.5, color: capable < needLow ? "var(--clg-ruby)" : "var(--clg-text-muted)" }}>
        Capacity check: {capable} Flex + Normal driver{capable === 1 ? "" : "s"} against the {needLow}–{needHigh} needed for the {target}-loads-a-week target
        {capable < needLow ? " — looks short." : "."}
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "16px 0 12px" }}>
        <FilterChip active={tier === "all"} onClick={() => setTier("all")}>All ({rows.length})</FilterChip>
        {TIERS.map((t) => (
          <FilterChip key={t} active={tier === t} onClick={() => setTier(t)}>{t} ({rows.filter((r) => r.tier === t).length})</FilterChip>
        ))}
        <div style={{ marginLeft: "auto" }}>
          <Button size="sm" variant="outline" iconLeft={<Download size={14} />} disabled={visible.length === 0} onClick={exportDrivers}>Export CSV</Button>
        </div>
      </div>

      {rows.length === 0 && !error ? (
        <EmptyState padding={24}>No drivers to rank.</EmptyState>
      ) : (
        <div style={{ overflowX: "auto" }}><Table columns={COLUMNS} rows={tableRows} /></div>
      )}

      <div style={{ marginTop: 16, fontSize: 11.5, color: "var(--clg-text-muted)", maxWidth: 820, lineHeight: 1.6 }}>
        Hours at empty = hours available − drive hours to the empty point (at 55 mph). Usable miles = hours at empty × 0.9 × 55; radius is half of that.
        Flex ≥ {flexMin} hrs at empty, Tight &lt; {tightMax} (proposed cut-offs, editable under Rules). Miles to the empty point are straight-line × {roadFactor} and marked “Est. miles”.
        Recap hours and approved home time are not fed in yet, so they are not counted. Drivers with no Samsara hours clock are listed last as “Missing hours”.
      </div>
    </PageShell>
  );
}
