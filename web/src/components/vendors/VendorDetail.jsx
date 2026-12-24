import { useMemo, useState } from "react";
import { ArrowLeft, Download, Loader2, Paperclip, Search } from "lucide-react";
import { Alert, Badge, Button, Input, Page } from "../../ds";
import DateRangeFilter from "../DateRangeFilter";
import WorkOrderDetailModal from "../workorders/WorkOrderDetailModal";
import ShopProfileCard from "./ShopProfileCard";
import { useVendorInvoices } from "../../hooks/useVendorInvoices";
import { downloadCsv } from "../../lib/exportCsv";

// Vendors -> one vendor: spend, invoices and open work for a date range. "Invoices" are its closed work orders (date = date_closed,
// the invoice date; amount = work order cost). Open jobs are always shown -- that's what the vendor is holding today.
// vendor = a vendors row, or { id: "none", name: "No vendor on file" } for work orders nobody attached a vendor to.
const money = (n) => "$" + Math.round(Number(n) || 0).toLocaleString();
const fmtDate = (iso) => (iso ? new Date(iso + (iso.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const label = { fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)" };
const card = { background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: "14px 16px" };
const th = { textAlign: "left", padding: "8px 10px", ...label, fontWeight: 700, whiteSpace: "nowrap" };
const td = { padding: "8px 10px", borderTop: "1px solid var(--clg-border-subtle)", fontSize: 12.5, verticalAlign: "top" };

export default function VendorDetail({ vendor, onBack, onGoToWorkOrders }) {
  const [range, setRange] = useState(undefined); // undefined until the date filter reports its starting preset (YTD)
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState(null);
  const { rows, loading, error, reload } = useVendorInvoices(vendor.id, range);
  const isNone = vendor.id === "none";

  const closed = useMemo(() => rows.filter((r) => r.status === "Closed"), [rows]);
  const open = useMemo(() => rows.filter((r) => r.status !== "Closed"), [rows]);
  const spend = closed.reduce((s, r) => s + (Number(r.cost) || 0), 0);
  const units = new Set(closed.map((r) => r.unit?.number).filter(Boolean));

  const byMonth = useMemo(() => {
    const m = new Map();
    for (const r of closed) { const k = (r.date_closed || "").slice(0, 7); if (!k) continue; const v = m.get(k) ?? { n: 0, spend: 0 }; v.n += 1; v.spend += Number(r.cost) || 0; m.set(k, v); }
    return [...m.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [closed]);
  const byCategory = useMemo(() => {
    const m = new Map();
    for (const r of closed) { const k = r.category || "Uncategorized"; const v = m.get(k) ?? { n: 0, spend: 0 }; v.n += 1; v.spend += Number(r.cost) || 0; m.set(k, v); }
    return [...m.entries()].sort((a, b) => b[1].spend - a[1].spend);
  }, [closed]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return closed;
    return closed.filter((r) => [r.wo_number, r.invoice_ref, r.po_number, r.unit?.number, r.category, r.description, r.complaint]
      .filter(Boolean).some((v) => String(v).toLowerCase().includes(q)));
  }, [closed, query]);

  const csv = () => downloadCsv(`vendor-${(vendor.name || "vendor").replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-invoices.csv`, shown, [
    { label: "Invoice date", value: (r) => r.date_closed }, { label: "Invoice #", value: (r) => r.invoice_ref }, { label: "WO", value: (r) => r.wo_number },
    { label: "Unit", value: (r) => r.unit?.number }, { label: "Category", value: (r) => r.category }, { label: "Description", value: (r) => r.description || r.complaint },
    { label: "Amount", value: (r) => r.cost }, { label: "PO", value: (r) => r.po_number }, { label: "Payment", value: (r) => r.payment_status },
  ]);

  const contact = [vendor.contact_name, vendor.contact_email].filter(Boolean).join(" · ");

  return (
    <Page maxWidth={1100}>
      <button type="button" onClick={onBack} style={{ all: "unset", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600, color: "var(--clg-royal)", marginBottom: 10 }}>
        <ArrowLeft size={14} /> All vendors
      </button>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <h1 style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 26, color: "var(--clg-navy)", margin: 0 }}>{vendor.name}</h1>
        {vendor.specialty_category && <Badge tone="neutral">{vendor.specialty_category}</Badge>}
      </div>
      {contact && <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginTop: 4 }}>{contact}</div>}
      {!isNone && <ShopProfileCard vendorId={vendor.id} />}
      {isNone && <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginTop: 4 }}>Work orders where no vendor was recorded (mostly Alvys maintenance records with no repair shop). Open one to set its vendor.</div>}

      <div style={{ margin: "14px 0" }}><DateRangeFilter onChange={setRange} defaultPresetId="ytd" /></div>
      {error && <Alert tone="critical" style={{ marginBottom: 12 }}>{error}</Alert>}

      {loading || range === undefined ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "40px 0", justifyContent: "center", color: "var(--clg-cool)" }}><Loader2 size={16} className="spin" /> Loading invoices…</div>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 14 }}>
            {[["Spend", money(spend)], ["Invoices", closed.length.toLocaleString()], ["Avg invoice", closed.length ? money(spend / closed.length) : "—"], ["Units serviced", units.size], ["Open now", open.length]].map(([k, v]) => (
              <div key={k} style={card}>
                <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 22, color: "var(--clg-navy)" }}>{v}</div>
                <div style={{ ...label, marginTop: 2 }}>{k}</div>
              </div>
            ))}
          </div>

          {open.length > 0 && (
            <div style={{ ...card, marginBottom: 14 }}>
              <div style={{ ...label, fontWeight: 700, color: "var(--clg-royal)", marginBottom: 6 }}>Open work at this vendor</div>
              {open.map((r) => (
                <button key={r.id} type="button" onClick={() => setOpenId(r.id)} style={{ all: "unset", cursor: "pointer", display: "flex", gap: 12, flexWrap: "wrap", width: "100%", padding: "5px 0", fontSize: 12.5 }}>
                  <span style={{ fontWeight: 700, color: "var(--clg-navy)", minWidth: 60 }}>{r.unit?.number ?? "—"}</span>
                  <span>{r.status}</span>
                  <span style={{ color: "var(--clg-text-muted)" }}>since {fmtDate(r.date_opened)}</span>
                  <span style={{ color: "var(--clg-text-muted)", flex: 1 }}>{r.complaint || r.description || r.category}</span>
                  <span style={{ fontWeight: 600 }}>{r.cost != null ? money(r.cost) : "No cost yet"}</span>
                </button>
              ))}
            </div>
          )}

          {closed.length > 0 && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 12, marginBottom: 14 }}>
              {[["Spend by month", byMonth.map(([k, v]) => [new Date(k + "-01T00:00:00").toLocaleDateString("en-US", { month: "short", year: "numeric" }), v])],
                ["Spend by category", byCategory]].map(([title, list]) => (
                <div key={title} style={card}>
                  <div style={{ ...label, fontWeight: 700, color: "var(--clg-royal)", marginBottom: 6 }}>{title}</div>
                  <table style={{ width: "100%", borderCollapse: "collapse" }}>
                    <tbody>
                      {list.slice(0, 12).map(([k, v]) => (
                        <tr key={k}><td style={{ ...td, padding: "5px 0" }}>{k}</td><td style={{ ...td, padding: "5px 0", color: "var(--clg-text-muted)", textAlign: "right" }}>{v.n} inv.</td><td style={{ ...td, padding: "5px 0", textAlign: "right", fontWeight: 600 }}>{money(v.spend)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          )}

          <div style={{ ...card, padding: 0, overflow: "hidden" }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "12px 14px" }}>
              <div style={{ ...label, fontWeight: 700, color: "var(--clg-royal)" }}>Invoices ({shown.length.toLocaleString()})</div>
              <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 320, marginLeft: "auto" }}>
                <Search size={14} style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", color: "var(--clg-cool)" }} />
                <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Invoice #, WO, unit, description…" style={{ paddingLeft: 30 }} aria-label="Search invoices" />
              </div>
              <Button size="sm" variant="outline" disabled={!shown.length} onClick={csv}><Download size={14} /> CSV</Button>
              {!isNone && onGoToWorkOrders && <Button size="sm" variant="outline" onClick={() => onGoToWorkOrders(vendor.id)}>Open in Work orders</Button>}
            </div>
            {shown.length === 0 ? (
              <div style={{ padding: "24px 14px", fontSize: 13, color: "var(--clg-text-muted)" }}>{closed.length ? "No invoices match your search." : "No invoices in this date range."}</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 760 }}>
                  <thead style={{ background: "var(--clg-surface-subtle)" }}>
                    <tr>{["Date", "Invoice #", "WO", "Unit", "Category", "Description", "Amount", "Payment"].map((h) => <th key={h} style={{ ...th, textAlign: h === "Amount" ? "right" : "left" }}>{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.id} onClick={() => setOpenId(r.id)} style={{ cursor: "pointer" }} title="Open work order">
                        <td style={{ ...td, whiteSpace: "nowrap" }}>{fmtDate(r.date_closed)}</td>
                        <td style={{ ...td, whiteSpace: "nowrap" }}>{r.invoice_ref || "—"}{r.receipt_path && <Paperclip size={12} style={{ marginLeft: 4, color: "var(--clg-text-muted)" }} aria-label="Receipt on file" />}</td>
                        <td style={{ ...td, whiteSpace: "nowrap", color: "var(--clg-royal)", fontWeight: 600 }}>{r.wo_number || "—"}</td>
                        <td style={td}>{r.unit?.number ?? "—"}</td>
                        <td style={td}>{r.category || "—"}</td>
                        <td style={{ ...td, color: "var(--clg-text-muted)", maxWidth: 320 }}>{r.description || r.complaint || "—"}</td>
                        <td style={{ ...td, textAlign: "right", fontWeight: 600, whiteSpace: "nowrap" }}>{r.cost != null ? money(r.cost) : "—"}</td>
                        <td style={td}>{r.payment_status || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {openId && <WorkOrderDetailModal workOrderId={openId} onClose={() => setOpenId(null)} onChanged={reload} />}
    </Page>
  );
}
