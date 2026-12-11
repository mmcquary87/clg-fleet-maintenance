import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { loadUnitDevices } from "../../hooks/useDevices";
import { KIND_LABEL, fmtDate } from "../devices/deviceShared";

// Devices (ELD / asset gateway / trailer sensors) on this unit now, and every device that has been on it.
// Managed from Fleet > Devices.
export default function UnitDevicesCard({ unitId }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    loadUnitDevices(unitId).then((d) => { if (alive) setData(d); });
    return () => { alive = false; };
  }, [unitId]);

  if (!data) return <div style={{ color: "var(--clg-cool)", fontSize: 13 }}><Loader2 size={14} className="spin" /> Loading devices…</div>;
  const past = data.history.filter((h) => h.removed_at);
  return (
    <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
      {data.current.length === 0 ? (
        <div style={{ color: "var(--clg-text-muted)" }}>No ELD, gateway or sensor is recorded on this unit.</div>
      ) : data.current.map((d) => (
        <div key={d.id} style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
          <span><strong>{KIND_LABEL[d.kind]}</strong> · {d.serial_number}{d.model ? ` (${d.model})` : ""}</span>
          <span style={{ color: "var(--clg-text-muted)" }}>{d.installed_at ? `since ${fmtDate(d.installed_at)}` : ""}</span>
        </div>
      ))}
      {past.length > 0 && (
        <div style={{ marginTop: 6, borderTop: "1px solid var(--clg-border-subtle)", paddingTop: 8 }}>
          <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-muted)", marginBottom: 4 }}>Previously on this unit</div>
          {past.map((h) => (
            <div key={h.id} style={{ color: "var(--clg-text-body)" }}>
              {KIND_LABEL[h.kind]} · {h.serial_number} <span style={{ color: "var(--clg-text-muted)" }}>({fmtDate(h.assigned_at)} – {fmtDate(h.removed_at)})</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
