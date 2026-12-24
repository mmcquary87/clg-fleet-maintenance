import { useMemo, useState } from "react";
import { Plus, Loader2, Pencil, Search, Download } from "lucide-react";
import { Button, Badge, Alert, Input, Page, PageHeader } from "../../ds";
import { useVendors } from "../../hooks/useVendors";
import { useVendorActivity } from "../../hooks/useVendorActivity";
import { useVendorSpend } from "../../hooks/useVendorSpend";
import { useIsMobile } from "../../hooks/useIsMobile";
import DateRangeFilter from "../DateRangeFilter";
import VendorForm from "./VendorForm";
import VendorDetail from "./VendorDetail";
import ShopReviewPanel from "./ShopReviewPanel";
import RecoSettingsPanel from "./RecoSettingsPanel";
import { downloadCsv } from "../../lib/exportCsv";

function fmtMoney(n) {
  return "$" + Math.round(n).toLocaleString();
}

function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "—";
}

function fmtDays(n) {
  if (n == null) return "—";
  return n < 1 ? `${Math.round(n * 24)}h` : `${n.toFixed(1)}d`;
}

// A vendor "owes an estimate" when a unit they're currently holding has no
// cost on file yet -- the one real, computable signal for that state (no
// separate estimate-requested timestamp exists, see useVendorActivity.js).
function owesEstimate(holding) {
  return holding.some((h) => !h.hasCost);
}

function VendorCard({ vendor, activity, spendRow, onEdit, onOpen, isMobile }) {
  const jobsYtd = spendRow?.jobs ?? 0;
  const spendYtd = spendRow?.spend ?? 0;
  const avgTicket = jobsYtd > 0 ? spendYtd / jobsYtd : 0;
  const holding = activity?.holding ?? [];
  const owed = owesEstimate(holding);

  const contactLine = [vendor.contact_name, vendor.phone || vendor.contact, vendor.contact_email].filter(Boolean).join(" · ");

  return (
    <div
      role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(); } }}
      aria-label={`Open ${vendor.name}: spend and invoices`}
      style={{
        background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: 22, position: "relative", cursor: "pointer",
        borderTop: owed ? "3px solid var(--clg-scarlet)" : undefined,
      }}>
      <button
        onClick={(e) => { e.stopPropagation(); onEdit(); }} title="Edit vendor" aria-label={`Edit ${vendor.name}`}
        style={{ position: "absolute", top: 18, right: 18, background: "none", border: "none", cursor: "pointer", color: "var(--clg-text-muted)" }}
      >
        <Pencil size={14} />
      </button>

      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, paddingRight: 24, flexWrap: "wrap" }}>
        <span style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
          <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 18, color: "var(--clg-navy)" }}>{vendor.name}</span>
          {vendor.status === "pending_review" && <Badge tone="accent">Needs review</Badge>}
          {vendor.status === "do_not_use" && <Badge tone="critical" title={vendor.do_not_use_reason || ""}>Do not use</Badge>}
          {vendor.specialty_category && <Badge tone="neutral">{vendor.specialty_category}</Badge>}
        </span>
        {owed && <span style={{ fontSize: 11.5, fontWeight: 700, color: "var(--clg-scarlet)", letterSpacing: "0.02em" }}>Owes an estimate</span>}
      </div>

      <div style={{ fontSize: 13, color: "var(--clg-text-body)", marginTop: 10, lineHeight: 1.55 }}>
        {holding.length > 0
          ? `Holding Unit${holding.length > 1 ? "s" : ""} ${holding.map((h) => h.unit).join(", ")} since ${fmtDate(holding[0].since)}.`
          : jobsYtd > 0
            ? `${jobsYtd} invoice${jobsYtd === 1 ? "" : "s"} in this date range, no open work right now.`
            : "No invoices in this date range."}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr 1fr" : "1fr 1fr 1fr 1fr", gap: 14, marginTop: 16, paddingTop: 14, borderTop: "1px solid var(--clg-border-subtle)" }}>
        <div>
          <div style={{ fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>Invoices</div>
          <div style={{ fontSize: 13, color: "var(--clg-navy)", fontWeight: 600, marginTop: 3 }}>{jobsYtd}</div>
        </div>
        <div>
          <div style={{ fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>Spend</div>
          <div style={{ fontSize: 13, color: "var(--clg-navy)", fontWeight: 600, marginTop: 3 }}>{fmtMoney(spendYtd)}</div>
        </div>
        <div>
          <div style={{ fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>Avg ticket</div>
          <div style={{ fontSize: 13, color: "var(--clg-navy)", fontWeight: 600, marginTop: 3 }}>{jobsYtd > 0 ? fmtMoney(avgTicket) : "—"}</div>
        </div>
        <div>
          <div style={{ fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)" }}>Avg turnaround (YTD)</div>
          <div style={{ fontSize: 13, color: "var(--clg-navy)", fontWeight: 600, marginTop: 3 }}>{fmtDays(activity?.avgTurnaroundDays)}</div>
        </div>
      </div>

      {contactLine && (
        <div style={{ marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--clg-border-subtle)", fontSize: 12, color: "var(--clg-text-muted)" }}>
          {contactLine}
        </div>
      )}
    </div>
  );
}

export default function VendorsView({ isAdmin, canApproveShops, myName, onGoToWorkOrders }) {
  const { vendors, loading, error, reload } = useVendors();
  const { byVendorId, loading: activityLoading } = useVendorActivity();
  const [range, setRange] = useState(undefined); // undefined until the date filter reports its starting preset (YTD)
  const { byVendorId: spendBy, loading: spendLoading, error: spendError, reload: reloadSpend } = useVendorSpend(range);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [openVendor, setOpenVendor] = useState(null);
  const isMobile = useIsMobile();

  const holdingCount = vendors.filter((v) => (byVendorId[v.id]?.holding.length ?? 0) > 0).length;
  const owingCount = vendors.filter((v) => owesEstimate(byVendorId[v.id]?.holding ?? [])).length;
  const totalSpend = Object.values(spendBy).reduce((s, r) => s + r.spend, 0);
  const none = spendBy.none;

  // Scoreboard order: a vendor sitting on your truck with no estimate first, then anyone holding a unit, then by spend in the range.
  const sortedVendors = useMemo(() => {
    return [...vendors].sort((a, b) => {
      const aOwes = owesEstimate(byVendorId[a.id]?.holding ?? []) ? 0 : 1;
      const bOwes = owesEstimate(byVendorId[b.id]?.holding ?? []) ? 0 : 1;
      if (aOwes !== bOwes) return aOwes - bOwes;
      const aHolding = (byVendorId[a.id]?.holding.length ?? 0) > 0 ? 0 : 1;
      const bHolding = (byVendorId[b.id]?.holding.length ?? 0) > 0 ? 0 : 1;
      if (aHolding !== bHolding) return aHolding - bHolding;
      return (spendBy[b.id]?.spend ?? 0) - (spendBy[a.id]?.spend ?? 0);
    });
  }, [vendors, byVendorId, spendBy]);

  // Search covers every vendor. Without a search, vendors with no invoices in the range and nothing open are folded away.
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) return sortedVendors.filter((v) => [v.name, v.specialty_category, v.contact_name].filter(Boolean).some((x) => x.toLowerCase().includes(q)));
    if (showAll) return sortedVendors;
    return sortedVendors.filter((v) => (spendBy[v.id]?.jobs ?? 0) > 0 || (byVendorId[v.id]?.holding.length ?? 0) > 0);
  }, [sortedVendors, query, showAll, spendBy, byVendorId]);
  const hiddenCount = query.trim() || showAll ? 0 : sortedVendors.length - visible.length;

  const exportVendors = () => {
    downloadCsv(`vendors-${new Date().toISOString().slice(0, 10)}.csv`, visible, [
      { label: "Vendor", value: (v) => v.name },
      { label: "Specialty", value: (v) => v.specialty_category || "" },
      { label: "Invoices", value: (v) => spendBy[v.id]?.jobs ?? 0 },
      { label: "Spend", value: (v) => Math.round((spendBy[v.id]?.spend ?? 0) * 100) / 100 },
      { label: "Last invoice", value: (v) => spendBy[v.id]?.lastClosed ? String(spendBy[v.id].lastClosed).slice(0, 10) : "" },
      { label: "Open jobs", value: (v) => spendBy[v.id]?.openJobs ?? 0 },
      { label: "Contact name", value: (v) => v.contact_name || "" },
      { label: "Phone", value: (v) => v.phone || v.contact || "" },
      { label: "Email", value: (v) => v.contact_email || "" },
    ]);
  };

  if (openVendor) {
    return <VendorDetail vendor={openVendor} onBack={() => setOpenVendor(null)} onGoToWorkOrders={onGoToWorkOrders} />;
  }

  return (
    <Page maxWidth={1100}>
      <PageHeader
        eyebrow="Vendors"
        title={<>{vendors.length} vendor{vendors.length === 1 ? "" : "s"}</>}
        lede={<>{range !== undefined && !spendLoading ? `$${Math.round(totalSpend).toLocaleString()} spent in this date range. ` : ""}{holdingCount > 0
              ? `${holdingCount} currently holding a unit of yours${owingCount > 0 ? `, ${owingCount} without an estimate on file` : ""}.`
              : "None currently holding a unit."} Click a vendor to see its invoices.</>}
        actions={<>
<Button size="sm" variant="outline" iconLeft={<Download size={14} />} disabled={visible.length === 0 || loading || spendLoading} onClick={exportVendors}>Export CSV</Button>
<Button size="sm" iconLeft={<Plus size={16} />} onClick={() => { setShowForm(true); setEditing(null); }}>New vendor</Button>
        </>}
      />

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", marginBottom: 16 }}>
        <div style={{ position: "relative", flex: isMobile ? "1 1 100%" : "0 1 320px" }}>
          <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--clg-cool)" }} />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search vendor, specialty, contact…" aria-label="Search vendors" style={{ paddingLeft: 30, fontSize: isMobile ? 16 : undefined }} />
        </div>
        <DateRangeFilter onChange={setRange} defaultPresetId="ytd" />
      </div>

      {showForm && !editing && (
        <VendorForm
          onCancel={() => setShowForm(false)}
          onSaved={() => { setShowForm(false); reload(); }}
        />
      )}

      {editing && (
        <VendorForm
          vendor={editing}
          onCancel={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}

      {(error || spendError) && (
        <Alert tone="critical" title="Couldn't load vendors" style={{ marginBottom: 16 }}>{error || spendError}</Alert>
      )}

      {none && none.jobs > 0 && !query.trim() && (
        <div role="button" tabIndex={0} onClick={() => setOpenVendor({ id: "none", name: "No vendor on file" })}
          onKeyDown={(e) => { if (e.key === "Enter") setOpenVendor({ id: "none", name: "No vendor on file" }); }}
          style={{ background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: "12px 16px", marginBottom: 16, cursor: "pointer", borderLeft: "3px solid var(--clg-scarlet)", fontSize: 13 }}>
          <strong style={{ color: "var(--clg-navy)" }}>{none.jobs.toLocaleString()} invoices (${Math.round(none.spend).toLocaleString()}, {totalSpend ? Math.round((100 * none.spend) / totalSpend) : 0}% of spend) have no vendor on file</strong>
          <span style={{ color: "var(--clg-text-muted)" }}> in this date range, so they aren't counted under any vendor below. Mostly Alvys maintenance records entered without a repair shop. Click to review them.</span>
        </div>
      )}

      {(isAdmin || canApproveShops) && (
        <ShopReviewPanel myName={myName} onChanged={() => { reload(); reloadSpend(); }} onEdit={(v) => { setEditing(v); setShowForm(false); }} />
      )}
      {isAdmin && <RecoSettingsPanel />}

      {loading || activityLoading || spendLoading || range === undefined ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "40px 0", justifyContent: "center", color: "var(--clg-cool)" }}>
          <Loader2 size={16} className="spin" /> Loading vendors…
        </div>
      ) : vendors.length === 0 ? (
        <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--clg-text-muted)", fontSize: 13, background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)" }}>
          No vendors yet. Add the shops you use so work orders can be attributed to them.
        </div>
      ) : visible.length === 0 ? (
        <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--clg-text-muted)", fontSize: 13, background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)" }}>
          {query.trim() ? "No vendors match." : "No vendor invoices in this date range."}
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16 }}>
          {visible.map((v) => (
            <VendorCard
              key={v.id} vendor={v} activity={byVendorId[v.id]} spendRow={spendBy[v.id]} isMobile={isMobile}
              onOpen={() => setOpenVendor(v)}
              onEdit={() => { setEditing(v); setShowForm(false); }}
            />
          ))}
        </div>
      )}

      {hiddenCount > 0 && !loading && (
        <div style={{ marginTop: 12 }}>
          <button type="button" onClick={() => setShowAll(true)} style={{ all: "unset", cursor: "pointer", fontSize: 12.5, fontWeight: 600, color: "var(--clg-royal)" }}>
            Show {hiddenCount} more vendor{hiddenCount === 1 ? "" : "s"} with no invoices in this date range
          </button>
        </div>
      )}
    </Page>
  );
}
