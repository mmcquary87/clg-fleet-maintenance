import { useMemo, useState } from "react";
import { Loader2, Download } from "lucide-react";
import { Badge, Button, Select, Alert, Page, PageHeader } from "../../../ds";
import { useAccounts } from "../../../hooks/useAccounts";
import { downloadCsv } from "../../../lib/exportCsv";

const TYPE_LABELS = { owner_operator: "Owner-operator", small_fleet: "Small fleet", brokerage_carrier: "Brokerage carrier", individual: "Individual" };
const TYPE_OPTIONS = [
  { value: "", label: "All types" },
  { value: "owner_operator", label: "Owner-operator" },
  { value: "small_fleet", label: "Small fleet" },
  { value: "brokerage_carrier", label: "Brokerage carrier" },
  { value: "individual", label: "Individual" },
];

export default function AccountsView({ onOpenAccount }) {
  const { accounts, loading, error } = useAccounts();
  const [typeFilter, setTypeFilter] = useState("");

  const filtered = useMemo(() => accounts.filter((a) => !typeFilter || a.account_type === typeFilter), [accounts, typeFilter]);

  const exportAccounts = () => {
    downloadCsv(`recruiting-accounts-${new Date().toISOString().slice(0, 10)}.csv`, filtered, [
      { label: "Name", value: (a) => a.legal_name || a.dba_name || "" },
      { label: "DBA", value: (a) => (a.legal_name && a.dba_name ? a.dba_name : "") },
      { label: "Type", value: (a) => TYPE_LABELS[a.account_type] || a.account_type || "" },
      { label: "DOT", value: (a) => a.dot_number || "" },
      { label: "MC", value: (a) => a.mc_number || "" },
      { label: "City", value: (a) => a.city || "" },
      { label: "State", value: (a) => a.state || "" },
      { label: "Contacts", value: (a) => a.contactCount ?? 0 },
      { label: "Cases", value: (a) => a.caseCount ?? 0 },
      { label: "Owner", value: (a) => a.ownerName || "" },
    ]);
  };

  return (
    <Page maxWidth={1100}>
      <PageHeader
        eyebrow="Recruiting"
        title={<>{accounts.length} account{accounts.length === 1 ? "" : "s"}</>}
        actions={<>
{accounts.length > 0 && (
          <div style={{ width: 190 }}>
            <Select options={TYPE_OPTIONS} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} />
          </div>
        )}
<Button size="sm" variant="outline" iconLeft={<Download size={14} />} disabled={loading || filtered.length === 0} onClick={exportAccounts}>Export CSV</Button>
        </>}
      />

      {error && <Alert tone="critical" title="Couldn't load accounts" style={{ marginBottom: 16 }}>{error}</Alert>}

      {loading ? (
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "40px 0", justifyContent: "center", color: "var(--clg-cool)" }}>
          <Loader2 size={16} className="spin" /> Loading accounts…
        </div>
      ) : accounts.length === 0 ? (
        <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--clg-text-muted)", fontSize: 13, background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)" }}>
          No accounts yet. Convert a lead (from its detail view) to create one.
        </div>
      ) : filtered.length === 0 ? (
        <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--clg-text-muted)", fontSize: 13, background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)" }}>
          No accounts match this filter.
        </div>
      ) : (
        <div style={{ background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", overflow: "hidden" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "var(--clg-size-small)" }}>
            <thead>
              <tr>
                {["Name", "Type", "DOT/MC", "Location", "Contacts", "Cases", "Owner"].map((label) => (
                  <th key={label} style={{
                    textAlign: "left", padding: "10px 12px", fontFamily: "var(--clg-font-heading)",
                    fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase",
                    color: "var(--clg-text-brand)", borderBottom: "2px solid var(--clg-border-default)", whiteSpace: "nowrap",
                  }}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map((a, i) => (
                <tr key={a.id} onClick={() => onOpenAccount(a.id)} style={{ background: i % 2 ? "var(--clg-surface-subtle)" : "transparent", cursor: "pointer" }}>
                  <td style={{ padding: "11px 12px", borderBottom: "1px solid var(--clg-border-subtle)", fontWeight: 600, color: "var(--clg-navy)" }}>{a.legal_name || a.dba_name}</td>
                  <td style={{ padding: "11px 12px", borderBottom: "1px solid var(--clg-border-subtle)" }}><Badge tone="neutral">{TYPE_LABELS[a.account_type] || a.account_type}</Badge></td>
                  <td style={{ padding: "11px 12px", borderBottom: "1px solid var(--clg-border-subtle)", color: "var(--clg-text-muted)" }}>
                    {[a.dot_number ? "DOT " + a.dot_number : null, a.mc_number ? "MC " + a.mc_number : null].filter(Boolean).join(" · ") || "—"}
                  </td>
                  <td style={{ padding: "11px 12px", borderBottom: "1px solid var(--clg-border-subtle)", color: "var(--clg-text-muted)" }}>{[a.city, a.state].filter(Boolean).join(", ") || "—"}</td>
                  <td style={{ padding: "11px 12px", borderBottom: "1px solid var(--clg-border-subtle)" }}>{a.contactCount}</td>
                  <td style={{ padding: "11px 12px", borderBottom: "1px solid var(--clg-border-subtle)" }}>{a.caseCount}</td>
                  <td style={{ padding: "11px 12px", borderBottom: "1px solid var(--clg-border-subtle)", color: "var(--clg-text-muted)" }}>{a.ownerName || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}
