import { useMemo, useState } from "react";
import { Plus, Loader2, Search, Gauge } from "lucide-react";
import { Button, Badge, Alert, Input, Page, PageHeader } from "../../ds";
import { useUnits } from "../../hooks/useUnits";
import { useUnitActivity } from "../../hooks/useUnitActivity";
import { useUnitFaults } from "../../hooks/useUnitFaults";
import { useIsMobile } from "../../hooks/useIsMobile";
import { worstStatus, resolveMilestone, nextDueDate, MILESTONES } from "../../lib/maintenanceSchedule";
import UnitForm from "./UnitForm";
import UnitDetailPage from "./UnitDetailPage";
import BulkPmIntervalEditor from "./BulkPmIntervalEditor";
import PmAlertsPanel from "./PmAlertsPanel";

const OWNERSHIP_BADGE = { penske_lease: "Penske", hale_lease: "Hale" };

function fmtMoney(n) {
  return "$" + Math.round(n).toLocaleString();
}

function conditionFor(unit, faults) {
  if (unit.can_move_load === false) return "down";
  if (faults?.activeSeverity) return "check_engine";
  return "ok";
}

const CONDITION_LABEL = { down: "Down — can't move a load", check_engine: "Check engine", ok: "OK" };

// Solid vs. ringed vs. royal isn't itself an accessible distinction (down
// vs. ok differ by hue alone) -- the adjacent flagBadge text in the same
// row already covers "down"/"check_engine", but a title/aria-label here
// means the dot itself isn't relying on color even before that badge is
// read, and covers the plain "ok" case which gets no badge at all.
function ConditionDot({ condition }) {
  const style = {
    down: { background: "var(--clg-ruby)", border: "none" },
    check_engine: { background: "transparent", border: "2px solid var(--clg-ruby)" },
    ok: { background: "var(--clg-royal)", border: "none" },
  }[condition];
  return (
    <span
      role="img"
      aria-label={CONDITION_LABEL[condition]}
      title={CONDITION_LABEL[condition]}
      style={{ width: 9, height: 9, borderRadius: "50%", flexShrink: 0, display: "inline-block", ...style }}
    />
  );
}

// Next PM, split into two answers: how much is LEFT (miles, or days/weeks for a date interval) and WHEN it is due
// (the odometer reading it's due at, or the date). Mileage wins when the unit has a mileage interval and odometer on
// file -- the same rule resolveMilestone() applies for the Overdue / Due soon badges, so the columns and badges agree.
// When a date interval is also set, its time left is shown underneath ("and/or" -- whichever comes first).
const PM_MILESTONE = MILESTONES.find((m) => m.key === "pm");
const fmtDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
function timeLeft(iso) {
  const days = Math.round((new Date(iso + "T00:00:00") - new Date(new Date().toISOString().slice(0, 10) + "T00:00:00")) / 86400000);
  const n = Math.abs(days);
  const span = n < 14 ? `${n} day${n === 1 ? "" : "s"}` : `${Math.floor(n / 7)} wks${n % 7 ? ` ${n % 7} d` : ""}`;
  return days < 0 ? `${span} overdue` : `${span} left`;
}
function pmInfo(unit) {
  const r = resolveMilestone(PM_MILESTONE, unit);
  const dateDue = nextDueDate(unit.last_pm_date, unit.pm_interval_days);
  if (r.usingMileage && r.nextOdometer != null) {
    return {
      status: r.status,
      left: r.milesRemaining < 0 ? `${Math.abs(r.milesRemaining).toLocaleString()} mi overdue` : `${r.milesRemaining.toLocaleString()} mi left`,
      leftAlt: dateDue ? `or ${timeLeft(dateDue)}` : null,
      dueAt: `${r.nextOdometer.toLocaleString()} mi`,
      dueAtAlt: dateDue ? `or ${fmtDate(dateDue)}` : null,
    };
  }
  if (dateDue) return { status: r.status, left: timeLeft(dateDue), leftAlt: null, dueAt: fmtDate(dateDue), dueAtAlt: null };
  if (r.nextOdometer != null) return { status: "unknown", left: "No odometer", leftAlt: null, dueAt: `${r.nextOdometer.toLocaleString()} mi`, dueAtAlt: null };
  return { status: "unknown", left: unit.pm_interval_miles || unit.pm_interval_days ? "No last PM on file" : "No interval set", leftAlt: null, dueAt: "—", dueAtAlt: null };
}
const PM_COLOR = { overdue: "var(--clg-status-critical)", due_soon: "var(--clg-scarlet)" };
function PmCell({ main, alt, status, strong }) {
  return (
    <div style={{ lineHeight: 1.3 }}>
      <div style={{ color: PM_COLOR[status] ?? (main.startsWith("No ") ? "var(--clg-text-muted)" : "var(--clg-text-body)"), fontWeight: strong && PM_COLOR[status] ? 700 : 400 }}>{main}</div>
      {alt && <div style={{ fontSize: 11, color: "var(--clg-text-muted)" }}>{alt}</div>}
    </div>
  );
}

function maintenanceBadge(status) {
  if (status === "overdue") return { tone: "critical", label: "Overdue" };
  if (status === "due_soon") return { tone: "accent", label: "Due soon" };
  return null;
}

// Sticky, lightweight glance panel -- deliberately not a place to cram every
// tab of the full unit page. Documents, the check-in log, work-order
// history, and the maintenance schedule editor all stay one click away via
// "View full profile" rather than being squeezed in here; this panel's job
// is the same one the design gave it: enough to judge the row without
// leaving the list.
function UnitPanel({ unit, activity, faults, isMobile, onOpenFull, onToggleActive }) {
  const isTrailer = unit.type === "Trailer";
  const condition = conditionFor(unit, faults);
  const maint = maintenanceBadge(worstStatus(unit));
  const openOrder = activity?.openOrder;

  return (
    <div style={{
      background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-raised)",
      borderTop: condition !== "ok" ? "3px solid var(--clg-scarlet)" : undefined,
      padding: 18, position: isMobile ? "static" : "sticky", top: 16, alignSelf: "start",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10.5, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-royal)" }}>
        {unit.type}{!unit.is_active && " · Inactive"}
        {OWNERSHIP_BADGE[unit.ownership] && <Badge tone="brand" style={{ marginLeft: 4 }}>{OWNERSHIP_BADGE[unit.ownership]}</Badge>}
        {unit.owner_operator_assigned && <Badge tone="outline" style={{ marginLeft: 4 }}>O/O</Badge>}
      </div>
      <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 26, color: "var(--clg-navy)", marginTop: 4 }}>
        {unit.number}
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
        {condition === "down" && <Badge tone="critical">Down</Badge>}
        {condition === "check_engine" && <Badge tone="accent" title={faults?.activeDescription || faults?.activeCode}>Check engine</Badge>}
        {maint && <Badge tone={maint.tone}>{maint.label}</Badge>}
        {unit.issue_tag && <Badge tone="accent">{unit.issue_tag}</Badge>}
      </div>
      {unit.issue_tag_note && (
        <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginTop: 6, fontStyle: "italic" }}>
          {unit.issue_tag_note}
        </div>
      )}

      <div style={{ fontSize: 12.5, color: "var(--clg-text-body)", marginTop: 12, lineHeight: 1.55 }}>
        {openOrder
          ? [openOrder.complaint || openOrder.description || openOrder.category, openOrder.vendor?.name ? `At ${openOrder.vendor.name}.` : null].filter(Boolean).join(" ")
          : "No open work right now."}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--clg-border-subtle)", fontSize: 12 }}>
        <div>
          <div style={{ fontSize: 9.5, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>Domicile</div>
          <div style={{ color: "var(--clg-navy)", fontWeight: 600, marginTop: 2 }}>{unit.domicile || "—"}</div>
        </div>
        {!isTrailer && (
          <div>
            <div style={{ fontSize: 9.5, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>Odometer</div>
            <div style={{ color: "var(--clg-navy)", fontWeight: 600, marginTop: 2 }}>{unit.odometer ? `${unit.odometer.toLocaleString()} mi` : "—"}</div>
          </div>
        )}
        {!isTrailer && (
          <div>
            <div style={{ fontSize: 9.5, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>Next PM</div>
            <div style={{ color: "var(--clg-navy)", fontWeight: 600, marginTop: 2 }}>{(() => { const p = pmInfo(unit); return p.dueAt === "—" ? p.left : `${p.left} · due at ${p.dueAt}`; })()}</div>
          </div>
        )}
        <div>
          <div style={{ fontSize: 9.5, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>Warranty</div>
          <div style={{ color: "var(--clg-navy)", fontWeight: 600, marginTop: 2 }}>{unit.warranty_status || "—"}</div>
        </div>
        <div>
          <div style={{ fontSize: 9.5, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>Spend YTD</div>
          <div style={{ color: "var(--clg-navy)", fontWeight: 600, marginTop: 2 }}>{activity ? fmtMoney(activity.spendYtd) : "$0"}</div>
        </div>
      </div>

      {isTrailer && (
        <div style={{ marginTop: 10, fontSize: 11, color: "var(--clg-text-muted)" }}>
          Trailers don't carry an odometer or PM interval in Alvys — not missing data, just not tracked for this equipment type.
        </div>
      )}

      <Button size="sm" fullWidth onClick={onOpenFull} style={{ marginTop: 14 }}>
        View full profile
      </Button>
      <button
        onClick={onToggleActive}
        style={{ marginTop: 10, width: "100%", background: "none", border: "none", color: "var(--clg-royal)", cursor: "pointer", fontSize: 11.5, textDecoration: "underline", padding: 0 }}
      >
        Mark {unit.is_active ? "inactive" : "active"}
      </button>
    </div>
  );
}

function UnitRow({ unit, activity, faults, selected, isTrailer, isMobile, onSelect }) {
  const condition = conditionFor(unit, faults);
  const flagBadge = condition === "down" ? <Badge tone="critical">Down</Badge>
    : condition === "check_engine" ? <Badge tone="accent" style={{ whiteSpace: "nowrap" }}>Check</Badge>
    : !unit.is_active ? <Badge tone="neutral">Inactive</Badge> : null;

  const pm = isTrailer ? null : pmInfo(unit);

  if (isMobile) {
    return (
      <div
        onClick={onSelect}
        style={{
          display: "flex", flexDirection: "column", gap: 4, padding: "12px 16px", cursor: "pointer",
          background: selected ? "var(--clg-surface-sunken)" : "transparent",
          boxShadow: selected ? "inset 3px 0 0 var(--clg-navy)" : "none",
          borderBottom: "1px solid var(--clg-border-subtle)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <ConditionDot condition={condition} />
            <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, color: "var(--clg-navy)" }}>{unit.number}</span>
            {OWNERSHIP_BADGE[unit.ownership] && <Badge tone="brand">{OWNERSHIP_BADGE[unit.ownership]}</Badge>}
            {unit.owner_operator_assigned && <Badge tone="outline">O/O</Badge>}
          </span>
          {flagBadge}
        </div>
        <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", paddingLeft: 15 }}>
          {isTrailer ? unit.vin || "—" : unit.current_location || "—"} · {fmtMoney(activity ? activity.spendYtd : 0)} YTD
        </div>
        {pm && (
          <div style={{ fontSize: 11.5, paddingLeft: 15, color: PM_COLOR[pm.status] ?? "var(--clg-text-muted)" }}>
            PM: {pm.left}{pm.dueAt !== "—" ? ` · due at ${pm.dueAt}` : ""}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      onClick={onSelect}
      style={{
        display: "grid",
        gridTemplateColumns: isTrailer ? "20px minmax(140px,1fr) 200px 100px 96px" : "20px minmax(140px,1fr) 100px 120px 120px 90px 80px",
        gap: 10, alignItems: "center", padding: "11px 16px", fontSize: 12.5, cursor: "pointer",
        background: selected ? "var(--clg-surface-sunken)" : "transparent",
        boxShadow: selected ? "inset 3px 0 0 var(--clg-navy)" : "none",
        borderBottom: "1px solid var(--clg-border-subtle)",
      }}
    >
      <ConditionDot condition={condition} />
      <div style={{ minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, color: "var(--clg-navy)" }}>{unit.number}</span>
          {OWNERSHIP_BADGE[unit.ownership] && <Badge tone="brand">{OWNERSHIP_BADGE[unit.ownership]}</Badge>}
          {unit.owner_operator_assigned && <Badge tone="outline">O/O</Badge>}
        </div>
        <div style={{ fontSize: 11, color: "var(--clg-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {isTrailer ? unit.vin || "—" : unit.current_location || "—"}
        </div>
      </div>
      {!isTrailer && <div style={{ color: "var(--clg-text-body)" }}>{unit.odometer ? `${unit.odometer.toLocaleString()} mi` : "—"}</div>}
      {!isTrailer && <PmCell main={pm.left} alt={pm.leftAlt} status={pm.status} strong />}
      {!isTrailer && <PmCell main={pm.dueAt} alt={pm.dueAtAlt} status={pm.status} />}
      <div style={{ color: "var(--clg-text-body)" }}>{activity ? fmtMoney(activity.spendYtd) : "$0"}</div>
      <div>{flagBadge}</div>
    </div>
  );
}

export default function UnitsView({ canViewAssetLifecycle }) {
  const { units, loading, error, reload, toggleActive } = useUnits();
  const { byUnitId, loading: activityLoading } = useUnitActivity();
  const { byUnitId: faultsByUnitId } = useUnitFaults();
  const [showForm, setShowForm] = useState(false);
  const [showPmBulkEditor, setShowPmBulkEditor] = useState(false);
  const [statusFilter, setStatusFilter] = useState("active");
  const [maintFilter, setMaintFilter] = useState("all");
  const [typeTab, setTypeTab] = useState("Truck");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState(null);
  const [openUnitId, setOpenUnitId] = useState(null);
  const isMobile = useIsMobile();

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    // A typed search is a request to find one specific unit -- it
    // overrides the status/type tabs rather than being narrowed by
    // them, so searching a real unit number never comes up empty just
    // because that unit happens to be inactive or on the other tab (a
    // unit wrongly flagged inactive, e.g. by 20260914010000_deactivate_
    // stale_trucks.sql's Samsara-sync heuristic, was otherwise
    // unfindable here at all).
    const rows = units
      .filter((u) => q || statusFilter === "all" || (statusFilter === "active" ? u.is_active : !u.is_active))
      .filter((u) => q || maintFilter === "all" || worstStatus(u) === maintFilter)
      .filter((u) => q || (typeTab === "Truck" ? u.type !== "Trailer" : u.type === "Trailer"))
      .filter((u) => {
        if (!q) return true;
        return [u.number, u.vin, u.current_location, u.plate_number].filter(Boolean).some((v) => v.toLowerCase().includes(q));
      });
    // Attention first (down, then check-engine), then by YTD spend --
    // never unit-number order, which buries every real problem behind
    // whichever unit happens to sort first alphabetically.
    return rows.sort((a, b) => {
      const rank = (u) => {
        const c = conditionFor(u, faultsByUnitId[u.id]);
        return c === "down" ? 0 : c === "check_engine" ? 1 : 2;
      };
      const rankDiff = rank(a) - rank(b);
      if (rankDiff !== 0) return rankDiff;
      return (byUnitId[b.id]?.spendYtd ?? 0) - (byUnitId[a.id]?.spendYtd ?? 0);
    });
  }, [units, statusFilter, maintFilter, typeTab, query, faultsByUnitId, byUnitId]);

  const truckCount = units.filter((u) => u.type !== "Trailer" && u.is_active).length;
  const trailerCount = units.filter((u) => u.type === "Trailer" && u.is_active).length;
  const downCount = units.filter((u) => u.is_active && u.can_move_load === false).length;
  const checkEngineCount = units.filter((u) => u.is_active && faultsByUnitId[u.id]?.activeSeverity).length;
  const inServiceCount = units.filter((u) => u.is_active).length - downCount;
  const leasedCount = units.filter((u) => u.is_active && u.ownership !== "owned").length;
  const maintOverdueCount = units.filter((u) => u.is_active && worstStatus(u) === "overdue").length;
  const maintDueSoonCount = units.filter((u) => u.is_active && worstStatus(u) === "due_soon").length;

  const selectedUnit = visible.find((u) => u.id === selectedId) || visible[0] || null;

  if (openUnitId) {
    return (
      <UnitDetailPage
        unitId={openUnitId}
        onBack={() => setOpenUnitId(null)}
        canViewAssetLifecycle={canViewAssetLifecycle}
      />
    );
  }

  return (
    <Page maxWidth={1400}>
      <PageHeader
        eyebrow="Units"
        title={<>{truckCount + trailerCount} active units</>}
        actions={<>
<div style={{ display: "flex", gap: 10, alignItems: "center", width: isMobile ? "100%" : "auto", flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: isMobile ? "1 1 100%" : "none", width: isMobile ? "auto" : 220 }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--clg-cool)" }} />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Unit, VIN, plate…" style={{ paddingLeft: 30, fontSize: isMobile ? 16 : undefined }} />
          </div>
          <Button variant="outline" size="sm" iconLeft={<Gauge size={16} />} onClick={() => setShowPmBulkEditor(true)}>Edit PM intervals</Button>
          <Button size="sm" iconLeft={<Plus size={16} />} onClick={() => setShowForm(true)}>New unit</Button>
        </div>
        </>}
      />

      {showForm && <UnitForm onCancel={() => setShowForm(false)} onSaved={() => { setShowForm(false); reload(); }} />}
      {showPmBulkEditor && <BulkPmIntervalEditor onClose={() => { setShowPmBulkEditor(false); reload(); }} />}
      {error && <Alert tone="critical" title="Couldn't load units" style={{ marginBottom: 16 }}>{error}</Alert>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 12, marginBottom: 20 }}>
        {[
          { label: "Down", value: downCount, warn: true },
          { label: "Check engine", value: checkEngineCount, warn: true },
          { label: "Maintenance overdue", value: maintOverdueCount, warn: true },
          { label: "Maintenance due soon", value: maintDueSoonCount, warn: true },
          { label: "In service", value: inServiceCount, warn: false },
          { label: "Leased (Penske/Hale)", value: leasedCount, warn: false },
        ].map((t) => (
          <div key={t.label} style={{
            background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)",
            padding: "14px 16px", borderTop: t.warn && t.value > 0 ? "3px solid var(--clg-scarlet)" : undefined,
          }}>
            <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 26, color: t.warn && t.value > 0 ? "var(--clg-ruby)" : "var(--clg-navy)" }}>{t.value}</div>
            <div style={{ fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)", marginTop: 2 }}>{t.label}</div>
          </div>
        ))}
      </div>

      <PmAlertsPanel />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "inline-flex", background: "var(--clg-surface-subtle)", borderRadius: "var(--clg-radius-md)", padding: 3, gap: 2 }}>
          {[{ key: "Truck", label: `Trucks (${truckCount})` }, { key: "Trailer", label: `Trailers (${trailerCount})` }].map((t) => (
            <button
              key={t.key}
              onClick={() => { setTypeTab(t.key); setSelectedId(null); }}
              style={{
                padding: "7px 14px", fontSize: 12, fontWeight: 700, fontFamily: "var(--clg-font-heading)", borderRadius: "var(--clg-radius-sm)",
                border: "none", cursor: "pointer",
                background: typeTab === t.key ? "var(--clg-navy)" : "transparent",
                color: typeTab === t.key ? "#fff" : "var(--clg-pewter)",
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: 6 }}>
            {[
              { key: "all", label: "All maintenance", color: "var(--clg-royal)" },
              { key: "overdue", label: "Overdue", color: "var(--clg-ruby)" },
              { key: "due_soon", label: "Due soon", color: "var(--clg-scarlet)" },
            ].map((f) => (
              <button
                key={f.key}
                onClick={() => setMaintFilter(f.key)}
                style={{
                  padding: "6px 12px", fontSize: 11.5, cursor: "pointer", borderRadius: "var(--clg-radius-sm)",
                  border: "1px solid " + (maintFilter === f.key ? f.color : "var(--clg-border-default)"),
                  background: maintFilter === f.key ? f.color : "#fff",
                  color: maintFilter === f.key ? "#fff" : "var(--clg-pewter)",
                }}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {["active", "inactive", "all"].map((f) => (
              <button
                key={f}
                onClick={() => setStatusFilter(f)}
                style={{
                  padding: "6px 12px", fontSize: 11.5, textTransform: "capitalize", cursor: "pointer", borderRadius: "var(--clg-radius-sm)",
                  border: "1px solid " + (statusFilter === f ? "var(--clg-royal)" : "var(--clg-border-default)"),
                  background: statusFilter === f ? "var(--clg-royal)" : "#fff",
                  color: statusFilter === f ? "#fff" : "var(--clg-pewter)",
                }}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading || activityLoading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "40px 0", justifyContent: "center", color: "var(--clg-cool)" }}>
          <Loader2 size={16} className="spin" /> Loading units…
        </div>
      ) : visible.length === 0 ? (
        <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--clg-text-muted)", fontSize: 13, background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)" }}>
          No units match.
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 300px", gap: 16, alignItems: "start" }}>
          <div style={{ background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", overflow: "hidden" }}>
            {!isMobile && (
              <div style={{
                display: "grid",
                gridTemplateColumns: typeTab === "Trailer" ? "20px minmax(140px,1fr) 200px 100px 96px" : "20px minmax(140px,1fr) 100px 120px 120px 90px 80px",
                gap: 10, padding: "10px 16px", background: "var(--clg-surface-subtle)",
                fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 9.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)",
              }}>
                <span />
                <span>Unit</span>
                {typeTab === "Trailer" ? <span>VIN</span> : <><span>Odometer</span><span>PM left</span><span>PM due at</span></>}
                <span>Spend YTD</span>
                <span>Flag</span>
              </div>
            )}
            {visible.map((u) => (
              <UnitRow
                key={u.id} unit={u} activity={byUnitId[u.id]} faults={faultsByUnitId[u.id]}
                selected={(selectedUnit?.id ?? visible[0]?.id) === u.id}
                isTrailer={typeTab === "Trailer"}
                isMobile={isMobile}
                // On a phone there's no room (or benefit) to show the
                // quick-glance panel between the list and the full profile --
                // a tap goes straight to UnitDetailPage, skipping the
                // "scroll past the whole list to see the panel below, then
                // tap View full profile" two-step desktop's master-detail
                // layout implies.
                onSelect={() => (isMobile ? setOpenUnitId(u.id) : setSelectedId(u.id))}
              />
            ))}
          </div>

          {!isMobile && selectedUnit && (
            <UnitPanel
              unit={selectedUnit} activity={byUnitId[selectedUnit.id]} faults={faultsByUnitId[selectedUnit.id]}
              isMobile={isMobile}
              onOpenFull={() => setOpenUnitId(selectedUnit.id)}
              onToggleActive={() => toggleActive(selectedUnit.id, !selectedUnit.is_active)}
            />
          )}
        </div>
      )}

    </Page>
  );
}
