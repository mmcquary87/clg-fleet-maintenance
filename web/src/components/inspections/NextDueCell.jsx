import { StatusPill } from "../../ds";
import { dueBand, dueText } from "../../lib/inspectionDue";

const TONE = { red: "red", yellow: "yellow", green: "green" };

function fmtDate(d) {
  return d ? new Date(d + "T00:00:00").toLocaleDateString() : "—";
}

function Pill({ days }) {
  const band = dueBand(days);
  return <StatusPill tone={TONE[band] ?? "neutral"}>{dueText(days)}</StatusPill>;
}

// A unit's next-due date with how far away (or overdue) it is. Older inspections of a unit show a
// dash: only the latest one carries the schedule.
function NextDueCell({ date, days }) {
  if (!date) return <span style={{ color: "var(--clg-text-muted)" }} title="Superseded by a newer inspection of this unit">—</span>;
  return (
    <span>
      {fmtDate(date)}
      <div style={{ marginTop: 2 }}><Pill days={days} /></div>
    </span>
  );
}

NextDueCell.Pill = Pill;
export default NextDueCell;
