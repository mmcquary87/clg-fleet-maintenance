import { useEffect, useState } from "react";
import { Alert, Button, Card, Eyebrow, Select, Toggle } from "../../ds";
import { supabase } from "../../lib/supabaseClient";
import { usePageAccessAdmin } from "../../hooks/usePageAccess";

// Settings -> Page access (admins). Role sets each person's default pages; flip a switch to give or take away a page for
// ONE person. Switching back to the role default removes the custom setting. Dispatch, Coaching and Insurance are also
// blocked in the database; the other pages are hidden from the menu and the page itself.
const GROUPS = [
  ["Overview", [["board", "Board"], ["tracking", "Tracking"], ["reloads", "Reloads"], ["operations", "Operations"]]],
  ["Work", [["workorders", "Work orders"], ["receiptInbox", "Receipt inbox"], ["intake", "New work order"]]],
  ["Fleet", [["spend", "Spend"], ["units", "Units"], ["devices", "Devices"], ["vendors", "Vendors"], ["findShop", "Find a shop"], ["insurance", "Insurance (also blocked in the database)"], ["inspections", "Inspections"]]],
  ["Drivers", [["roster", "Drivers"], ["hometime", "Home time"], ["driverSafety", "Safety Scorecard"], ["accountability", "Accountability"], ["coaching", "Coaching (also blocked in the database)"], ["payrollAudit", "Empty-mile audit (payroll; also blocked in the database)"]]],
  ["Planning & dispatch", [["planning", "Recommendations"], ["dispatch", "Dispatch screens and Next moves (also blocked in the database)"]]],
  ["Shop & recruiting", [["mechanic", "Mechanic queue"], ["recruiting", "Recruiting"]]],
];
const small = { fontSize: 12, color: "var(--clg-text-muted)" };

export default function PageAccessPanel() {
  const [people, setPeople] = useState([]);
  const [myId, setMyId] = useState(null);
  const [userId, setUserId] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const { access, error, setPage } = usePageAccessAdmin(userId || null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setMyId(data?.user?.id ?? null));
    supabase.from("profiles").select("id, full_name, role").order("full_name").then(({ data }) => setPeople((data ?? []).filter((p) => !["driver", "planning_agent"].includes(p.role))));
  }, []);

  const flip = async (key, allowed) => { setBusy(true); setMsg(null); setMsg(await setPage(key, allowed)); setBusy(false); };
  const person = people.find((p) => p.id === userId);

  return (
    <Card>
      <Eyebrow tone="brand">Page access</Eyebrow>
      <p style={{ ...small, margin: "4px 0 10px", maxWidth: 680 }}>
        Pick a person, then switch pages on or off for them. Their role sets the starting point; "custom" marks a page you changed. Company Brain has its own switches in the Company Brain section.
      </p>
      <Select value={userId} onChange={(e) => { setUserId(e.target.value); setMsg(null); }} aria-label="Person" style={{ maxWidth: 360 }}
        placeholder="Choose a person…" options={people.filter((p) => p.id !== myId).map((p) => ({ value: p.id, label: `${p.full_name || p.id} (${p.role})` }))} />
      {(msg || error) && <Alert tone="critical" style={{ marginTop: 10 }}>{msg || error}</Alert>}
      {userId && access && (
        <div style={{ marginTop: 14 }}>
          <div style={{ ...small, marginBottom: 8 }}>{person?.full_name} · role {person?.role}</div>
          {GROUPS.map(([group, items]) => (
            <div key={group} style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)", marginBottom: 4 }}>{group}</div>
              {items.map(([key, label]) => {
                const a = access[key];
                if (!a) return null;
                return (
                  <div key={key} style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "6px 0", borderTop: "1px solid var(--clg-border, #E1E5EC)" }}>
                    <Toggle label={label} checked={a.allowed} disabled={busy} onChange={(v) => flip(key, v)} style={{ flex: "1 1 260px" }} />
                    <span style={small}>{a.custom ? `custom (role default: ${a.default ? "on" : "off"})` : "role default"}</span>
                    {a.custom && <Button size="sm" variant="outline" disabled={busy} onClick={() => flip(key, a.default)}>Reset</Button>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
