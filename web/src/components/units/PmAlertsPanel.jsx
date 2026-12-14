import { useEffect, useState } from "react";
import { Copy, Check } from "lucide-react";
import { supabase } from "../../lib/supabaseClient";

// Fleet -> Units: trucks whose PM alert has fired this cycle (5,000 / 2,500 / 1,000 mi left, PM due, then every 1,000 mi over --
// stages are rules in Dispatch -> Rules). Built hourly by generate_pm_alerts(), which also opens an internal Next move (Teams once
// the webhook is set). Each line carries the message for the driver signed into the truck in Samsara; it is NOT sent to the
// driver automatically (pm_alerts.driver_send_enabled is off) -- copy it to send by hand.
const stageLabel = (stage, left) =>
  stage > 0 ? `${left.toLocaleString()} mi left` : stage === 0 && left >= 0 ? "PM due now" : `${Math.abs(left).toLocaleString()} mi overdue`;

export default function PmAlertsPanel() {
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(null);
  const [copied, setCopied] = useState(null);

  useEffect(() => {
    supabase.rpc("pm_alerts_current").then(({ data }) => setRows((data ?? []).sort((a, b) => a.miles_left_now - b.miles_left_now)));
  }, []);

  if (rows.length === 0) return null;

  const copy = async (r) => {
    try { await navigator.clipboard.writeText(r.driver_message); setCopied(r.unit_id); setTimeout(() => setCopied(null), 2000); } catch { /* clipboard blocked */ }
  };

  return (
    <div style={{ background: "#fff", borderRadius: "var(--clg-radius-md)", boxShadow: "var(--clg-shadow-resting)", padding: "12px 16px", marginBottom: 16, borderTop: "3px solid var(--clg-scarlet)" }}>
      <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 10.5, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-royal)" }}>
        PM alerts · {rows.length} truck{rows.length === 1 ? "" : "s"}
      </div>
      <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", margin: "2px 0 8px" }}>
        Heads-up at 5,000, 2,500 and 1,000 miles, at PM due, then every 1,000 miles over. Driver messages are ready but not sent automatically yet.
      </div>
      {rows.map((r) => {
        const urgent = r.miles_left_now <= 1000;
        return (
          <div key={r.unit_id} style={{ borderTop: "1px solid var(--clg-border-subtle)", padding: "7px 0" }}>
            <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", fontSize: 12.5 }}>
              <span style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, color: "var(--clg-navy)", minWidth: 56 }}>{r.unit_number}</span>
              <span style={{ fontWeight: 700, color: urgent ? "var(--clg-status-critical)" : "var(--clg-text-body)", minWidth: 120 }}>{stageLabel(r.stage, r.miles_left_now)}</span>
              <span style={{ color: "var(--clg-text-muted)" }}>Due at {Number(r.next_due_odometer).toLocaleString()} mi</span>
              <span style={{ color: "var(--clg-text-muted)" }}>Driver: {r.driver_name || "nobody signed in"}</span>
              <button type="button" onClick={() => setOpen(open === r.unit_id ? null : r.unit_id)} aria-expanded={open === r.unit_id}
                style={{ all: "unset", cursor: "pointer", marginLeft: "auto", fontSize: 12, fontWeight: 600, color: "var(--clg-royal)" }}>
                {open === r.unit_id ? "Hide driver message" : "Driver message"}
              </button>
            </div>
            {open === r.unit_id && (
              <div style={{ marginTop: 6, padding: "8px 10px", background: "var(--clg-surface-subtle)", borderRadius: 6, fontSize: 12.5, display: "flex", gap: 10, alignItems: "flex-start" }}>
                <span style={{ flex: 1 }}>{r.driver_message}</span>
                <button type="button" onClick={() => copy(r)} aria-label={`Copy message for truck ${r.unit_number}`}
                  style={{ all: "unset", cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, fontWeight: 600, color: "var(--clg-royal)" }}>
                  {copied === r.unit_id ? <><Check size={13} /> Copied</> : <><Copy size={13} /> Copy</>}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
