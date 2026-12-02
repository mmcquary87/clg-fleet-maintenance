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

// Status bands for the Inspections summary bar (Annual and Mid-Trip). Urgency decreases along the brand's
// blue-grey ramp, not a traffic light: Ruby, Royal, Navy, Pewter, Mercury (all existing tokens).
export const STATUS_BANDS = [
  { id: "red", label: "overdue or due inside 14 days", color: "var(--clg-ruby)", text: "var(--clg-ruby)", test: (d) => d < 14 },
  { id: "b14", label: "due in 14 to 29 days", color: "var(--clg-royal)", text: "var(--clg-royal)", test: (d) => d >= 14 && d <= 29 },
  { id: "b30", label: "due in 30 to 59 days", color: "var(--clg-navy)", text: "var(--clg-navy)", test: (d) => d >= 30 && d <= 59 },
  { id: "b60", label: "due in 60 to 89 days", color: "var(--clg-pewter)", text: "var(--clg-pewter)", test: (d) => d >= 60 && d <= 89 },
  { id: "b90", label: "due in 90 days or more", color: "var(--clg-mercury)", text: "var(--clg-cool)", test: (d) => d >= 90 },
];

export function statusBand(days) {
  if (days == null) return null;
  return STATUS_BANDS.find((b) => b.test(days))?.id ?? null;
}

export function bandCounts(daysList) {
  const counts = Object.fromEntries(STATUS_BANDS.map((b) => [b.id, 0]));
  daysList.forEach((d) => { const id = statusBand(d); if (id) counts[id] += 1; });
  return counts;
}
