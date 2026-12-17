import { Fragment, useMemo, useState } from "react";
import { Loader2, Search, Download, FileUp, ChevronDown, ChevronRight } from "lucide-react";
import { Card, Badge, Eyebrow, Alert, Input, Button, Select } from "../../ds";
import { useAllWorkOrders } from "../../hooks/useAllWorkOrders";
import { useVendors } from "../../hooks/useVendors";
import { useWorkOrderStats } from "../../hooks/useWorkOrderStats";
import { useIsMobile } from "../../hooks/useIsMobile";
import { downloadCsv } from "../../lib/exportCsv";
import { CATEGORIES } from "../../lib/categories";
import { blockedOnText } from "../../lib/workOrderLane";
import DateRangeFilter from "../DateRangeFilter";
import WorkOrderDetailModal from "./WorkOrderDetailModal";
import IntacctExportModal from "./IntacctExportModal";

// CSV export has always been one row per category/cost -- back when each
// category was its own work_orders row that was automatic; now that
// several categories can live as line items under one work order, this
// explodes each one back into its own CSV row (using the line item's own
// category/cost/chargeback fields) so the exported spreadsheet's
// granularity doesn't change. A work order with no line items (the common
// single-category case) exports exactly as it always has.
function flattenForCsv(rows) {
  return rows.flatMap((o) => {
    if (!o.lineItems || o.lineItems.length === 0) return [o];
    return o.lineItems.map((li) => ({
      ...o,
      category: li.category,
      description: li.description || o.description,
      cost: li.cost,
      is_chargeback: li.is_chargeback,
      chargeback_driver_name: li.chargeback_driver_name,
    }));
  });
}

const EXPORT_COLUMNS = [
  { label: "WO #", value: (o) => o.wo_number },
  { label: "Unit", value: (o) => o.unit?.number },
  { label: "Category", value: (o) => o.category },
  { label: "Severity", value: (o) => o.severity },
  { label: "Issue", value: (o) => o.complaint || o.description },
  { label: "Vendor", value: (o) => o.vendor?.name },
  { label: "Status", value: (o) => o.status },
  { label: "Date opened", value: (o) => o.date_opened },
  { label: "Date closed", value: (o) => o.date_closed },
  { label: "Cost", value: (o) => Number(o.cost) || 0 },
  { label: "Invoice / ref #", value: (o) => o.invoice_ref },
  { label: "PO number", value: (o) => o.po_number },
  { label: "Chargeback", value: (o) => (o.is_chargeback ? "Yes" : "No") },
  { label: "Chargeback driver", value: (o) => o.chargeback_driver_name },
  { label: "Payment status", value: (o) => (o.payment_status === "paid" ? "Paid" : "Unpaid") },
  { label: "Payment method", value: (o) => o.payment_method },
  { label: "Paid on", value: (o) => o.paid_at },
  { label: "Payment ref", value: (o) => o.payment_reference },
];

const STATUS_TABS = ["All", "Needs approval", "Open", "In Progress", "Closed", "Voided"];

function money(n) {
  return `$${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
}

// Whole days only -- date_opened/date_closed are dates, not timestamps, so
// there's no honest way to show hours the way a live "2d 4h" clock would.
function daysBetween(startStr, endStr) {
  const start = new Date(startStr + "T00:00:00");
  const end = new Date(endStr + "T00:00:00");
  return Math.max(0, Math.round((end - start) / 86400000));
}

function ageDays(o) {
  if (!o.date_opened) return null;
  if (o.status === "Closed") return o.date_closed ? daysBetween(o.date_opened, o.date_closed) : null;
  return daysBetween(o.date_opened, new Date().toISOString().slice(0, 10));
}

// One invoice can still produce several work_orders rows (one per line
// item/category -- Spend, CSV/Intacct export, and chargebacks all depend on
// that), but sharing a work_order_group_id (set at creation, see
// NewWorkOrderForm.jsx and WorkOrderDetailModal.jsx's close/add-invoice
// flows) lets the list bundle them back into one entry. Preserves `rows`'
// own order (already sorted by urgency/age) by grouping at each row's first
// occurrence rather than re-sorting.
function groupByWorkOrder(rows) {
  const map = new Map();
  for (const o of rows) {
    const key = o.work_order_group_id || o.id;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(o);
  }
  return Array.from(map.values());
}

// Phone-width replacement for the 8-column table -- that table only ever
// reflowed by horizontal-scrolling (no useIsMobile branch at all before
// this), which is unusable at phone width. One card per order, same data/
// color rules as the table row (isOpen contrast, blocked-on text, chargeback
// badges), tap opens the same WorkOrderDetailModal.
function WorkOrderCard({ order, onOpen }) {
  const isOpen = !order.voided && order.status !== "Closed";
  const age = ageDays(order);
  return (
    <button
      onClick={onOpen}
      style={{
        display: "block", width: "100%", textAlign: "left", cursor: "pointer", border: "none",
        borderBottom: "1px solid var(--clg-border-subtle)", background: "none", padding: "14px 16px",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontFamily: "var(--clg-font-mono, monospace)", fontWeight: isOpen ? 700 : 400, fontSize: 12.5, color: isOpen ? "var(--clg-ruby)" : "var(--clg-text-muted)" }}>
              {order.wo_number || "—"}
            </span>
            <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, color: "var(--clg-navy)" }}>
              Unit {order.unit?.number || "—"}
            </span>
          </div>
          <div style={{ fontSize: 13.5, fontWeight: isOpen ? 600 : 400, color: isOpen ? "var(--clg-text-body)" : "var(--clg-text-muted)", marginTop: 4 }}>
            {order.complaint || order.description || "—"}
          </div>
          <div style={{ fontSize: 11.5, color: isOpen ? "var(--clg-navy)" : "var(--clg-text-muted)", marginTop: 4 }}>
            {blockedOnText(order)}{order.vendor?.name ? ` · ${order.vendor.name}` : ""}
          </div>
        </div>
        <div style={{ textAlign: "right", flexShrink: 0 }}>
          <div style={{
            fontFamily: "var(--clg-font-mono, monospace)", fontSize: 13, fontWeight: 700,
            color: isOpen && !order.cost ? "var(--clg-mercury)" : isOpen ? "var(--clg-navy)" : "var(--clg-text-muted)",
            fontStyle: isOpen && !order.cost ? "italic" : "normal",
          }}>
            {isOpen && !order.cost ? "No est." : money(order.cost)}
          </div>
          {age != null && (
            <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 11.5, color: isOpen ? "var(--clg-scarlet)" : "var(--clg-text-muted)", marginTop: 4 }}>
              {age}d
            </div>
          )}
        </div>
      </div>
      {order.is_chargeback && (
        <div style={{ marginTop: 8, display: "flex", gap: 6 }}>
          <Badge tone="critical">Chargeback</Badge>
          <Badge tone={order.chargeback_deducted_at ? "brand" : "outline"}>
            {order.chargeback_deducted_at ? "Deducted" : "Not deducted"}
          </Badge>
        </div>
      )}
    </button>
  );
}

// Several line items from one invoice (same work_order_group_id) collapse
// into one card -- tap to expand into the individual WorkOrderCards
// underneath, each still opening its own WorkOrderDetailModal untouched.
function GroupedWorkOrderCard({ orders, expanded, onToggle, onOpen }) {
  const anyOpen = orders.some((o) => !o.voided && o.status !== "Closed");
  const totalCost = orders.reduce((s, o) => s + (o.voided ? 0 : Number(o.cost) || 0), 0);
  const age = Math.max(0, ...orders.map((o) => ageDays(o) ?? 0));
  const lead = orders[0];
  return (
    <div style={{ borderBottom: "1px solid var(--clg-border-subtle)" }}>
      <button
        onClick={onToggle}
        style={{
          display: "block", width: "100%", textAlign: "left", cursor: "pointer", border: "none",
          background: "none", padding: "14px 16px",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontFamily: "var(--clg-font-mono, monospace)", fontWeight: anyOpen ? 700 : 400, fontSize: 12.5, color: anyOpen ? "var(--clg-ruby)" : "var(--clg-text-muted)" }}>
                {lead.wo_number || "—"} +{orders.length - 1}
              </span>
              <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, color: "var(--clg-navy)" }}>
                Unit {lead.unit?.number || "—"}
              </span>
            </div>
            <div style={{ fontSize: 13.5, fontWeight: anyOpen ? 600 : 400, color: anyOpen ? "var(--clg-text-body)" : "var(--clg-text-muted)", marginTop: 4, display: "flex", alignItems: "center", gap: 4 }}>
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              {orders.map((o) => o.category).join(" + ")}
            </div>
            <div style={{ fontSize: 11.5, color: anyOpen ? "var(--clg-navy)" : "var(--clg-text-muted)", marginTop: 4 }}>
              {orders.length} line items{lead.vendor?.name ? ` · ${lead.vendor.name}` : ""}
            </div>
          </div>
          <div style={{ textAlign: "right", flexShrink: 0 }}>
            <div style={{ fontFamily: "var(--clg-font-mono, monospace)", fontSize: 13, fontWeight: 700, color: anyOpen ? "var(--clg-navy)" : "var(--clg-text-muted)" }}>
              {money(totalCost)}
            </div>
            {age != null && (
              <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 11.5, color: anyOpen ? "var(--clg-scarlet)" : "var(--clg-text-muted)", marginTop: 4 }}>
                {age}d
              </div>
            )}
          </div>
        </div>
      </button>
      {expanded && (
        <div style={{ background: "var(--clg-surface-subtle)" }}>
          {orders.map((o) => <WorkOrderCard key={o.id} order={o} onOpen={() => onOpen(o.id)} />)}
        </div>
      )}
    </div>
  );
}

export default function WorkOrdersView({ initialCategory, initialVendorId, isAdmin }) {
  const [range, setRange] = useState(null);
  const [tab, setTab] = useState("All");
  const [category, setCategory] = useState(initialCategory || "All");
  const [unit, setUnit] = useState("All");
  const [query, setQuery] = useState("");
  const [vendorId, setVendorId] = useState(initialVendorId || "");
  const { vendors } = useVendors();
  const vendorOptions = useMemo(() => [
    { value: "", label: "All vendors" }, { value: "none", label: "No vendor on file" },
    ...[...vendors].sort((a, b) => a.name.localeCompare(b.name)).map((v) => ({ value: v.id, label: v.name })),
  ], [vendors]);
  const { orders, loading, loadingMore, hasMore, loadMore, error, reload } = useAllWorkOrders(range, { voidedOnly: tab === "Voided", search: query, vendorId: vendorId || null });
  const { stats } = useWorkOrderStats(range, vendorId || null);
  const [openId, setOpenId] = useState(null);
  const [intacctExportOpen, setIntacctExportOpen] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState(() => new Set());
  const isMobile = useIsMobile();

  const toggleGroup = (groupId) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  };

  const unitOptions = useMemo(() => {
    return ["All", ...Array.from(new Set(orders.map((o) => o.unit?.number).filter(Boolean))).sort()];
  }, [orders]);

  // The true counts for this date range, independent of how many rows are
  // actually loaded into `orders` -- see useWorkOrderStats.
  const tabCounts = {
    All: stats.total,
    "Needs approval": stats.needsApproval,
    Open: stats.open,
    "In Progress": stats.inProgress,
    Closed: stats.closed,
    Voided: stats.voided,
  };

  const filtered = useMemo(() => {
    return orders
      .filter((o) => {
        if (tab === "All") return true;
        if (tab === "Voided") return o.voided;
        if (o.voided) return false;
        if (tab === "Needs approval") return o.approval_status === "needs_approval";
        return o.status === tab;
      })
      // A multi-category invoice's own top-level category is just its
      // first line item's -- match on ANY of its line items too, so
      // filtering by "Tires" surfaces a WO whose primary category is
      // "Brakes" but which also has a Tires line item.
      .filter((o) => category === "All" || o.category === category || o.lineItems?.some((li) => li.category === category))
      .filter((o) => unit === "All" || o.unit?.number === unit)
      .filter((o) => {
        if (!query.trim()) return true;
        const q = query.toLowerCase();
        return [o.wo_number, o.unit?.number, o.vendor?.name, o.category, o.description, o.complaint, o.invoice_ref, ...(o.lineItems ?? []).flatMap((li) => [li.category, li.description])]
          .filter(Boolean).some((v) => v.toLowerCase().includes(q));
      })
      // Who's blocking it first (needs your approval), then oldest/longest-
      // open first within each group -- the more urgent read for an open
      // list than the hook's default newest-first ordering.
      .sort((a, b) => {
        const aBlocked = a.approval_status === "needs_approval" ? 0 : 1;
        const bBlocked = b.approval_status === "needs_approval" ? 0 : 1;
        if (aBlocked !== bBlocked) return aBlocked - bBlocked;
        const aOpen = a.status !== "Closed" ? 0 : 1;
        const bOpen = b.status !== "Closed" ? 0 : 1;
        if (aOpen !== bOpen) return aOpen - bOpen;
        return (ageDays(b) ?? 0) - (ageDays(a) ?? 0);
      });
  }, [orders, tab, category, unit, query]);

  // Grouped only for display (list/card rendering) -- totals, CSV export,
  // and Intacct export below all keep reading `filtered` directly, one row
  // per category, unaffected by how the list bundles them visually.
  const groups = useMemo(() => groupByWorkOrder(filtered), [filtered]);

  const totalCost = filtered.reduce((s, o) => s + (o.voided ? 0 : Number(o.cost) || 0), 0);
  const openCount = tabCounts.Open + tabCounts["In Progress"];
  const openNoCostCount = orders.filter((o) => !o.voided && o.status !== "Closed" && !o.cost).length;

  // Closed/voided rows drop to Pewter/Cool so open work is the only thing
  // with contrast (CLG OS design package: "Closed rows drop to Pewter/
  // Cool... open work is the only thing with contrast"). `nested` rows are
  // the exploded line items under an expanded group summary row.
  const renderRow = (o, { striped, nested } = {}) => {
    const isOpen = !o.voided && o.status !== "Closed";
    const rowFg = isOpen ? "var(--clg-text-body)" : "var(--clg-text-muted)";
    const age = ageDays(o);
    return (
      <tr
        key={o.id}
        onClick={() => setOpenId(o.id)}
        style={{ background: nested ? "var(--clg-surface-subtle)" : striped ? "var(--clg-surface-subtle)" : "transparent", cursor: "pointer" }}
      >
        <td style={{ padding: "10px 14px", paddingLeft: nested ? 28 : 14, fontFamily: "var(--clg-font-mono, monospace)", fontWeight: isOpen ? 700 : 400, color: isOpen ? "var(--clg-ruby)" : "var(--clg-text-muted)", borderBottom: "1px solid var(--clg-border-subtle)", whiteSpace: "nowrap" }}>
          {o.wo_number || "—"}
        </td>
        <td style={{ padding: "10px 14px", fontFamily: "var(--clg-font-mono, monospace)", fontWeight: 600, color: "var(--clg-navy)", borderBottom: "1px solid var(--clg-border-subtle)" }}>
          {o.unit?.number || "—"}
        </td>
        <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)", maxWidth: 280, fontWeight: isOpen ? 600 : 400, color: rowFg }}>
          {o.complaint || o.description || "—"}
          {o.is_chargeback && <Badge tone="critical" style={{ marginLeft: 6 }}>Chargeback</Badge>}
          {o.is_chargeback && (
            <Badge tone={o.chargeback_deducted_at ? "brand" : "outline"} style={{ marginLeft: 6 }}>
              {o.chargeback_deducted_at ? "Deducted" : "Not deducted"}
            </Badge>
          )}
        </td>
        <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)", color: isOpen ? "var(--clg-navy)" : "var(--clg-text-muted)" }}>
          {blockedOnText(o)}
        </td>
        <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)", color: rowFg }}>
          {o.vendor?.name || "—"}
        </td>
        <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)", textAlign: "right", fontFamily: "var(--clg-font-mono, monospace)", color: isOpen && !o.cost ? "var(--clg-mercury)" : rowFg, fontStyle: isOpen && !o.cost ? "italic" : "normal" }}>
          {isOpen && !o.cost ? "No estimate" : money(o.cost)}
        </td>
        <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)" }}>
          {!o.cost ? (
            <span style={{ color: "var(--clg-mercury)", fontStyle: "italic" }}>—</span>
          ) : (
            <>
              <Badge tone={o.payment_status === "paid" ? "brand" : "outline"}>
                {o.payment_status === "paid" ? "Paid" : "Unpaid"}
              </Badge>
              {o.exported_to_intacct_at && (
                <Badge tone="neutral" style={{ marginLeft: 6 }} title={`Exported to Sage Intacct ${o.exported_to_intacct_at.slice(0, 10)}`}>
                  Exported
                </Badge>
              )}
            </>
          )}
        </td>
        <td style={{
          padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)", textAlign: "right",
          fontFamily: "var(--clg-font-heading)", fontWeight: 700,
          color: isOpen ? "var(--clg-scarlet)" : "var(--clg-text-muted)",
        }}>
          {age != null ? `${age}d` : "—"}
        </td>
      </tr>
    );
  };

  const renderGroupSummary = (rows, striped) => {
    const groupId = rows[0].work_order_group_id;
    const expanded = expandedGroups.has(groupId);
    const lead = rows[0];
    const anyOpen = rows.some((o) => !o.voided && o.status !== "Closed");
    const rowFg = anyOpen ? "var(--clg-text-body)" : "var(--clg-text-muted)";
    const totalGroupCost = rows.reduce((s, o) => s + (o.voided ? 0 : Number(o.cost) || 0), 0);
    const age = Math.max(0, ...rows.map((o) => ageDays(o) ?? 0));
    const allPaid = rows.every((o) => o.payment_status === "paid");
    const anyPaid = rows.some((o) => o.payment_status === "paid");
    return (
      <tr
        key={groupId}
        onClick={() => toggleGroup(groupId)}
        style={{ background: striped ? "var(--clg-surface-subtle)" : "transparent", cursor: "pointer" }}
      >
        <td style={{ padding: "10px 14px", fontFamily: "var(--clg-font-mono, monospace)", fontWeight: anyOpen ? 700 : 400, color: anyOpen ? "var(--clg-ruby)" : "var(--clg-text-muted)", borderBottom: "1px solid var(--clg-border-subtle)", whiteSpace: "nowrap" }}>
          {lead.wo_number || "—"} +{rows.length - 1}
        </td>
        <td style={{ padding: "10px 14px", fontFamily: "var(--clg-font-mono, monospace)", fontWeight: 600, color: "var(--clg-navy)", borderBottom: "1px solid var(--clg-border-subtle)" }}>
          {lead.unit?.number || "—"}
        </td>
        <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)", maxWidth: 280, fontWeight: anyOpen ? 600 : 400, color: rowFg }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {rows.map((o) => o.category).join(" + ")}
          </span>
        </td>
        <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)", color: "var(--clg-text-muted)" }}>
          {rows.length} line items
        </td>
        <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)", color: rowFg }}>
          {lead.vendor?.name || "—"}
        </td>
        <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)", textAlign: "right", fontFamily: "var(--clg-font-mono, monospace)", color: rowFg }}>
          {money(totalGroupCost)}
        </td>
        <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)" }}>
          <Badge tone={allPaid ? "brand" : anyPaid ? "outline" : "outline"}>
            {allPaid ? "Paid" : anyPaid ? "Partially paid" : "Unpaid"}
          </Badge>
        </td>
        <td style={{
          padding: "10px 14px", borderBottom: "1px solid var(--clg-border-subtle)", textAlign: "right",
          fontFamily: "var(--clg-font-heading)", fontWeight: 700,
          color: anyOpen ? "var(--clg-scarlet)" : "var(--clg-text-muted)",
        }}>
          {age != null ? `${age}d` : "—"}
        </td>
      </tr>
    );
  };

  return (
    <div style={{ padding: isMobile ? "16px 12px" : "28px", fontFamily: "var(--clg-font-body)", color: "var(--clg-text-body)", maxWidth: 1100, margin: "0 auto" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: isMobile ? "flex-start" : "flex-end", marginBottom: 16, flexWrap: "wrap", gap: 12, flexDirection: isMobile ? "column" : "row" }}>
        <div>
          <Eyebrow tone="brand">Work Orders</Eyebrow>
          <h2 style={{ fontSize: "var(--clg-size-h4)", fontWeight: 700, marginTop: 4 }}>
            {tabCounts.All} order{tabCounts.All === 1 ? "" : "s"}
          </h2>
          {!isMobile && (
            <p style={{ fontSize: 13.5, color: "var(--clg-text-muted)", marginTop: 6 }}>
              {openCount} open, {tabCounts.Closed} closed. Open items are sorted by who's blocking them, then by age.
              {hasMore && ` Showing the ${orders.length.toLocaleString()} most recent below — load more to reach older ones.`}
            </p>
          )}
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", width: isMobile ? "100%" : "auto", flexWrap: "wrap" }}>
          <div style={{ position: "relative", flex: isMobile ? "1 1 100%" : "none", width: isMobile ? "auto" : 260 }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--clg-cool)" }} />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search unit, vendor, category…" style={{ paddingLeft: 30, fontSize: isMobile ? 16 : undefined }} />
          </div>
          <div style={{ width: isMobile ? 130 : 130 }}>
            <Select value={unit} onChange={(e) => setUnit(e.target.value)} options={unitOptions} />
          </div>
          <div style={{ width: isMobile ? "100%" : 200 }}>
            <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)} options={vendorOptions} aria-label="Vendor" />
          </div>
          {/* CSV/Intacct exports are office/accounting workflows -- dropped on
              mobile rather than squeezed in, same reasoning as hiding
              Insurance from the mechanic role: not a field task. */}
          {!isMobile && (
            <>
              <Button
                variant="outline" size="sm" iconLeft={<Download size={14} />}
                onClick={() => downloadCsv(`work-orders-${new Date().toISOString().slice(0, 10)}.csv`, flattenForCsv(filtered), EXPORT_COLUMNS)}
                disabled={filtered.length === 0}
              >
                Export CSV
              </Button>
              {isAdmin && (
                <Button variant="outline" size="sm" iconLeft={<FileUp size={14} />} onClick={() => setIntacctExportOpen(true)}>
                  Export to Intacct
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {intacctExportOpen && <IntacctExportModal onClose={() => setIntacctExportOpen(false)} />}

      <div style={{ marginBottom: 14 }}>
        <DateRangeFilter onChange={setRange} />
      </div>

      <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
        {STATUS_TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            style={{
              padding: "7px 14px", fontSize: 12.5, cursor: "pointer", borderRadius: "var(--clg-radius-pill)",
              border: "1px solid " + (tab === t ? "var(--clg-navy)" : "var(--clg-reflection)"),
              background: tab === t ? "var(--clg-navy)" : "#fff",
              color: tab === t ? "#fff" : "var(--clg-pewter)",
              boxShadow: tab === t ? "none" : "var(--clg-shadow-resting)",
            }}
          >
            {t} · {tabCounts[t]}
          </button>
        ))}
      </div>

      <div style={{
        display: "inline-flex", flexWrap: "wrap", background: "var(--clg-smoke)",
        borderRadius: "var(--clg-radius-md)", padding: 3, gap: 2, marginBottom: 14,
      }}>
        {["All", ...CATEGORIES].map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            style={{
              padding: "6px 11px", borderRadius: 3, border: "none", cursor: "pointer",
              fontFamily: "var(--clg-font-heading)", fontSize: 11.5, fontWeight: 600, whiteSpace: "nowrap",
              background: category === c ? "var(--clg-royal)" : "transparent",
              color: category === c ? "#fff" : "var(--clg-pewter)",
            }}
          >
            {c}
          </button>
        ))}
      </div>

      {error && <Alert tone="critical" title="Couldn't load work orders" style={{ marginBottom: 16 }}>{error}</Alert>}

      <Card padding={0}>
        {loading ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "40px 0", justifyContent: "center", color: "var(--clg-cool)" }}>
            <Loader2 size={16} className="spin" /> Loading work orders…
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--clg-text-muted)", fontSize: 13 }}>
            No work orders match.
          </div>
        ) : isMobile ? (
          <div>
            {groups.map((rows) =>
              rows.length === 1
                ? <WorkOrderCard key={rows[0].id} order={rows[0]} onOpen={() => setOpenId(rows[0].id)} />
                : (
                  <GroupedWorkOrderCard
                    key={rows[0].work_order_group_id}
                    orders={rows}
                    expanded={expandedGroups.has(rows[0].work_order_group_id)}
                    onToggle={() => toggleGroup(rows[0].work_order_group_id)}
                    onOpen={setOpenId}
                  />
                )
            )}
            <div style={{ display: "flex", justifyContent: "space-between", padding: "12px 16px", fontSize: 12.5, fontWeight: 600, color: "var(--clg-navy)" }}>
              <span>Total</span>
              <span style={{ fontFamily: "var(--clg-font-mono, monospace)" }}>{money(totalCost)}</span>
            </div>
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--clg-size-small)" }}>
              <thead>
                <tr>
                  {["WO", "Unit", "Issue", "Blocked on", "Vendor", "Cost", "Payment", "Age"].map((h) => (
                    <th key={h} style={{
                      textAlign: h === "Cost" || h === "Age" ? "right" : "left", padding: "10px 14px", fontFamily: "var(--clg-font-heading)",
                      fontSize: 11, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase",
                      color: "var(--clg-text-brand)", borderBottom: "2px solid var(--clg-border-default)", whiteSpace: "nowrap",
                    }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups.map((rows, i) =>
                  rows.length === 1 ? (
                    renderRow(rows[0], { striped: i % 2 === 1 })
                  ) : (
                    <Fragment key={rows[0].work_order_group_id}>
                      {renderGroupSummary(rows, i % 2 === 1)}
                      {expandedGroups.has(rows[0].work_order_group_id) && rows.map((o) => renderRow(o, { nested: true }))}
                    </Fragment>
                  )
                )}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={5} style={{ padding: "10px 14px", textAlign: "right", fontWeight: 600, color: "var(--clg-navy)" }}>Total</td>
                  <td style={{ padding: "10px 14px", textAlign: "right", fontFamily: "var(--clg-font-mono, monospace)", fontWeight: 700, color: "var(--clg-navy)" }}>
                    {money(totalCost)}
                  </td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>

      {hasMore && (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, marginTop: 16 }}>
          <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}
            iconLeft={loadingMore ? <Loader2 size={14} className="spin" /> : null}>
            {loadingMore ? "Loading…" : `Load ${Math.min(500, tabCounts.All - orders.length).toLocaleString()} more`}
          </Button>
          <span style={{ fontSize: 11.5, color: "var(--clg-text-muted)" }}>
            {orders.length.toLocaleString()} of {tabCounts.All.toLocaleString()} loaded — totals above already reflect all of them, the table and CSV export don't until you load more.
          </span>
        </div>
      )}

      {openNoCostCount > 0 && (
        <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginTop: 14, lineHeight: 1.6, maxWidth: 760 }}>
          {openNoCostCount} of {openCount} open item{openCount === 1 ? "" : "s"} {openNoCostCount === 1 ? "has" : "have"} no cost on file yet — nothing to price the delay against until a vendor sends one.
        </div>
      )}

      {openId && (
        <WorkOrderDetailModal
          workOrderId={openId}
          onClose={() => setOpenId(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}
