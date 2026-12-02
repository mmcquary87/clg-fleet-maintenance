import { nextDueDate, ANNUAL_INSPECTION_INTERVAL_DAYS, MIDTRIP_DEFAULT_INTERVAL_DAYS } from "./maintenanceSchedule";

// Next-due logic for the Inspections lists, kept consistent with the Annual Inspections console and
// the Unit page's Service tab: whichever of Alvys's own due date and the date computed from the
// unit's last-done date is further out wins (a real inspection can only push the due date forward).
//   annual:   last_annual_inspection_date + 364 days
//   mid-trip: last_midtrip_date + the unit's mid-trip interval (90 days when none is set)
// Only a unit's most recent inspection of each kind carries a next-due date; older ones are history.

const later = (a, b) => (a && b ? (a > b ? a : b) : a || b || null);

export function unitNextDue(kind, unit, alvysDue, fallbackInspectedAt) {
  if (kind === "annual") {
    return later(alvysDue ?? null, nextDueDate(unit?.last_annual_inspection_date, ANNUAL_INSPECTION_INTERVAL_DAYS))
      ?? nextDueDate(fallbackInspectedAt, ANNUAL_INSPECTION_INTERVAL_DAYS);
  }
  const interval = unit?.midtrip_interval_days ?? MIDTRIP_DEFAULT_INTERVAL_DAYS;
  return later(alvysDue ?? null, nextDueDate(unit?.last_midtrip_date, interval))
    ?? nextDueDate(fallbackInspectedAt, interval);
}

export function daysUntil(dateStr) {
  if (!dateStr) return null;
  const today = new Date().toISOString().slice(0, 10);
  return Math.round((new Date(dateStr + "T00:00:00") - new Date(today + "T00:00:00")) / 86400000);
}

// Same bands as the Annual Inspections console: overdue or under 14 days red, 14-29 yellow, else green.
export function dueBand(days) {
  if (days == null) return null;
  if (days < 14) return "red";
  if (days <= 29) return "yellow";
  return "green";
}

export function dueText(days) {
  if (days == null) return "";
  if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? "" : "s"} overdue`;
  if (days === 0) return "due today";
  return `in ${days} day${days === 1 ? "" : "s"}`;
}

// For each (kind, unit): the id of its most recent inspection, so only that row shows a next-due date.
export function latestIds(rows) {
  const best = new Map();
  for (const r of rows) {
    const k = `${r.kind}:${r.unitId}`;
    const cur = best.get(k);
    if (!cur || r.inspected_at > cur.inspected_at) best.set(k, r);
  }
  return new Set([...best.values()].map((r) => `${r.kind}:${r.id}`));
}
