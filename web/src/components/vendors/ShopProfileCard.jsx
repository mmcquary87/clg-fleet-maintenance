import { MapPin, Phone } from "lucide-react";
import { Badge } from "../../ds";
import { useShopProfile, shopAddress, mapsLink } from "../../hooks/useShopDb";

// Vendor page: the shop side of a vendor — where it is, how to reach it, and what it actually does for CLG
// (capabilities from non-voided work orders, per category). Stats are hidden by the server from roles that may not see
// vendor cost (drivers, recruiters).
const label = { fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-muted)" };
const card = { background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: "14px 16px", marginTop: 14 };
const td = { padding: "6px 8px", borderTop: "1px solid var(--clg-border-subtle)", fontSize: 12.5 };
const money = (n) => (n == null ? "—" : "$" + Math.round(Number(n)).toLocaleString());

const QUALITY = { street: "street address", rooftop: "exact address", city: "city only (approx.)", failed: "address not found on a map" };

export default function ShopProfileCard({ vendorId }) {
  const { shop, caps, aliases, loading } = useShopProfile(vendorId);
  if (loading || !shop) return null;
  const addr = shopAddress(shop);
  const map = mapsLink(shop);
  return (
    <div style={card}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
        <span style={{ ...label, fontWeight: 700, color: "var(--clg-royal)" }}>Shop</span>
        {shop.status === "pending_review" && <Badge tone="accent">Needs review</Badge>}
        {shop.status === "do_not_use" && <Badge tone="critical">Do not use</Badge>}
        {shop.is_mobile_service && <Badge tone="brand">Mobile</Badge>}
        {shop.is_24_7 && <Badge tone="brand">24/7</Badge>}
      </div>
      {shop.status === "do_not_use" && shop.do_not_use_reason && (
        <div style={{ fontSize: 12.5, color: "var(--clg-scarlet)", marginBottom: 6 }}>Do not use: {shop.do_not_use_reason}</div>
      )}
      <div style={{ display: "flex", gap: 18, flexWrap: "wrap", fontSize: 13 }}>
        <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
          <MapPin size={14} />
          {addr ? (map ? <a href={map} target="_blank" rel="noreferrer" style={{ color: "var(--clg-royal)" }}>{addr}</a> : addr) : <span style={{ color: "var(--clg-text-muted)" }}>No address yet</span>}
          {shop.lat != null && (
            <span style={{ fontSize: 11.5, color: "var(--clg-text-muted)" }}>
              ({shop.location_source === "gps_inferred" ? "approx. — where our truck sat during a repair" : QUALITY[shop.geocode_quality] ?? "on map"})
            </span>
          )}
        </span>
        {shop.phone && (
          <a href={`tel:${shop.phone_normalized || shop.phone}`} style={{ display: "inline-flex", gap: 6, alignItems: "center", color: "var(--clg-royal)" }}>
            <Phone size={14} /> {shop.phone}
          </a>
        )}
        {shop.website && <a href={/^https?:/i.test(shop.website) ? shop.website : `https://${shop.website}`} target="_blank" rel="noreferrer" style={{ color: "var(--clg-royal)" }}>{shop.website}</a>}
      </div>
      {caps.length > 0 && (
        <div style={{ overflowX: "auto", marginTop: 10 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 520 }}>
            <thead>
              <tr>{["What they do for us", "Jobs", "Median cost", "Avg turnaround", "Back within 30 days", "Last job"].map((h) => (
                <th key={h} style={{ ...label, textAlign: "left", padding: "6px 8px", fontWeight: 700 }}>{h}</th>
              ))}</tr>
            </thead>
            <tbody>
              {caps.map((c) => (
                <tr key={c.category}>
                  <td style={td}>{c.category}</td>
                  <td style={td}>{c.job_count}</td>
                  <td style={td}>{money(c.median_cost)}</td>
                  <td style={td}>{c.avg_turnaround_days == null ? "—" : `${Number(c.avg_turnaround_days).toFixed(1)} d`}</td>
                  <td style={td}>{c.repeat_repair_rate == null ? "—" : `${Math.round(Number(c.repeat_repair_rate) * 100)}%`}</td>
                  <td style={td}>{c.last_job_date ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ fontSize: 11, color: "var(--clg-text-muted)", marginTop: 4 }}>
            Non-voided work orders only. "Back within 30 days" = the same truck needed the same kind of work again within 30 days, at any shop.
          </div>
        </div>
      )}
      {aliases.length > 1 && (
        <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginTop: 8 }}>
          Seen on receipts as: {[...new Set(aliases.map((a) => a.alias_name))].slice(0, 6).join(" · ")}
        </div>
      )}
    </div>
  );
}
