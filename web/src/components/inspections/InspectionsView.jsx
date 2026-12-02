import { useState } from "react";
import { Eyebrow } from "../../ds";
import AllInspectionsView from "./AllInspectionsView";
import MidTripInspectionsView from "./MidTripInspectionsView";
import AnnualInspectionComplianceView from "../compliance/AnnualInspectionComplianceView";

const VIEWS = [
  { id: "all", label: "All" },
  { id: "annual", label: "Annual Inspections" },
  { id: "midtrip", label: "Mid-Trip Inspections" },
];
const STORAGE_KEY = "clg_inspections_view";

function initialView() {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return VIEWS.some((x) => x.id === v) ? v : "all";
  } catch {
    return "all";
  }
}

// One Inspections page for both kinds, with a selector: All (every completed inspection together),
// Annual Inspections (the DOT annual compliance console, with each unit's filed reports) and
// Mid-Trip Inspections (every mid-trip completed in CLGOS).
export default function InspectionsView({ onGoToWorkOrders, onGoToUnits }) {
  const [view, setViewState] = useState(initialView);
  const setView = (v) => {
    setViewState(v);
    try { localStorage.setItem(STORAGE_KEY, v); } catch { /* ignore */ }
  };

  return (
    <div>
      <div style={{ padding: "24px 28px 8px", fontFamily: "var(--clg-font-body)" }}>
        <Eyebrow>Fleet</Eyebrow>
        <h2 style={{ fontSize: 24, marginTop: 4, marginBottom: 14 }}>Inspections</h2>
        <div role="tablist" aria-label="Inspection type" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {VIEWS.map((v) => {
            const active = view === v.id;
            return (
              <button
                key={v.id}
                role="tab"
                aria-selected={active}
                onClick={() => setView(v.id)}
                style={{
                  border: "1px solid " + (active ? "var(--clg-navy)" : "var(--clg-border-default)"),
                  background: active ? "var(--clg-navy)" : "var(--clg-surface-card)",
                  color: active ? "#fff" : "var(--clg-text-body)",
                  borderRadius: "var(--clg-radius-pill, 999px)", padding: "7px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer",
                }}
              >
                {v.label}
              </button>
            );
          })}
        </div>
      </div>
      {view === "all" && <AllInspectionsView />}
      {view === "annual" && <AnnualInspectionComplianceView onGoToWorkOrders={onGoToWorkOrders} onGoToUnits={onGoToUnits} />}
      {view === "midtrip" && <MidTripInspectionsView />}
    </div>
  );
}
