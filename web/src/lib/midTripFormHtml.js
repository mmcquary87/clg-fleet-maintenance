// Printable / viewable form for a filed mid-trip PM Safety Check inspection.
//
// Builds one self-contained HTML document laid out like CLG's paper form: header block,
// every checklist item with its OK / Fail (tractor) or OK / Defect (trailer) boxes whether it
// passed or failed, the tire and brake grids, the certification, the mechanic's signature
// and the service facility. The same document is shown on screen (in an iframe) and printed /
// saved as a PDF, so what is seen is exactly what prints. Items come from the fixed lists in
// midTripInspectionItems.js merged with the saved record by key, so an inspection filed
// before an item existed still shows every line (blank, not hidden).

import {
  TRACTOR_WALKAROUND_ITEMS, TRACTOR_UNDER_HOOD_TRUCK_ITEMS, TRACTOR_FIFTH_WHEEL_ITEMS,
  TRACTOR_TIRE_POSITIONS, TRACTOR_BRAKE_POSITIONS, PM_SERVICE_LEVELS,
  TRAILER_BRAKE_SYSTEM_ITEMS, TRAILER_CATEGORY_ITEMS, TRAILER_TIRE_POSITIONS, TRAILER_BRAKE_LINING_POSITIONS,
} from "./midTripInspectionItems";
import { CLG_LOGO_DATA_URI } from "./clgLogoDataUri";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const box = (on, tone) => `<span class="box${on ? ` on ${tone}` : ""}">${on ? (tone === "bad" ? "&#10007;" : "&#10003;") : ""}</span>`;

function fmtDate(d) {
  if (!d) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : esc(d);
}

function checklistTable(items, saved, badLabel) {
  const byKey = new Map((saved ?? []).map((c) => [c.key, c]));
  const rows = items.map((item) => {
    const s = byKey.get(item.key);
    const st = s?.status ?? null;
    const bad = st === "fail" || st === "defect_repaired";
    return `<tr class="${bad ? "flag" : ""}">
      <td class="item">${esc(item.label)}${item.sublabel ? `<div class="sub">${esc(item.sublabel)}</div>` : ""}</td>
      <td class="c">${box(st === "ok", "good")}</td>
      <td class="c">${box(bad, "bad")}</td>
      <td class="note">${esc(s?.note)}</td>
    </tr>`;
  }).join("");
  return `<table class="grid"><thead><tr><th>Item</th><th class="c">OK</th><th class="c">${esc(badLabel)}</th><th>Notes</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function tireTable(positions, saved, withStatus, valueLabel) {
  const rows = positions.map((p) => {
    const r = (saved ?? []).find((t) => t.position === p);
    return `<tr class="${r?.ok === false ? "flag" : ""}"><td class="item">${esc(p)}</td>
      ${withStatus ? `<td class="c">${box(r?.ok === true, "good")}</td><td class="c">${box(r?.ok === false, "bad")}</td>` : ""}
      <td>${esc(r?.value)}</td></tr>`;
  }).join("");
  return `<table class="grid"><thead><tr><th>Position</th>${withStatus ? `<th class="c">OK</th><th class="c">Fail</th>` : ""}<th>${esc(valueLabel)}</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function brakeTable(positions, saved, isTractor) {
  const rows = positions.map((p) => {
    const r = (saved ?? []).find((b) => b.position === p);
    return isTractor
      ? `<tr class="${r?.ok === false ? "flag" : ""}"><td class="item">${esc(p)}</td><td>${esc(r?.pad_measurement)}</td><td>${esc(r?.adjustment_measurement)}</td><td class="c">${box(r?.ok === true, "good")}</td><td class="c">${box(r?.ok === false, "bad")}</td></tr>`
      : `<tr><td class="item">${esc(p)}</td><td>${esc(r?.pad_measurement)}</td></tr>`;
  }).join("");
  return isTractor
    ? `<table class="grid"><thead><tr><th>Position</th><th>Pad measurement</th><th>Adjustment</th><th class="c">OK</th><th class="c">Fail</th></tr></thead><tbody>${rows}</tbody></table>`
    : `<table class="grid"><thead><tr><th>Position</th><th>Lining measurement</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// Suggested file name for Print / Save as PDF: "Mid Trip - <unit> - <date performed>". The browser
// uses the document title as the default PDF file name, so this is also the page <title>.
export function midTripFileName(insp, unitNumber) {
  const clean = (v) => String(v ?? "").replace(/[\\/:*?"<>|]+/g, "-").trim();
  const unit = clean(unitNumber) || "Unit";
  const date = clean(insp.inspected_at) || "no date";
  return `Mid Trip - ${unit} - ${date}`;
}

const yn = (v) => (v == null ? "&mdash;" : v ? "Yes" : "No");

export function midTripFormHtml(insp, unitNumber) {
  const isTractor = insp.unit_type !== "Trailer";
  const saved = insp.checklist ?? [];
  const flaggedCount = saved.filter((c) => c.status && c.status !== "ok").length;
  const passedLater = insp.reinspected_and_passed === true;
  const failed = !passedLater && (insp.overall_result === "Fail" || flaggedCount > 0);

  const banner = failed
    ? `<div class="banner bad">FAILED &mdash; ${flaggedCount} item${flaggedCount === 1 ? "" : "s"} flagged, not yet re-inspected</div>`
    : passedLater
      ? `<div class="banner good">PASSED${flaggedCount > 0 ? ` after repair${insp.reinspection_date ? ` &mdash; re-inspected ${fmtDate(insp.reinspection_date)}` : ""}` : ""}</div>`
      : `<div class="banner good">PASSED</div>`;

  const pm = PM_SERVICE_LEVELS.find((l) => l.value === insp.pm_service_level)?.label ?? insp.pm_service_level;
  const header = isTractor
    ? `<tr><td><b>Unit #</b> ${esc(unitNumber)}</td><td><b>Date</b> ${fmtDate(insp.inspected_at)}</td><td><b>Driver</b> ${esc(insp.driver_name)}</td></tr>
       <tr><td><b>Mileage</b> ${esc(insp.mileage)}</td><td colspan="2"><b>VIN</b> ${esc(insp.vin)}</td></tr>
       <tr><td colspan="2"><b>PM service level</b> ${esc(pm)}</td><td><b>Overall result</b> ${esc(insp.overall_result)}</td></tr>`
    : `<tr><td><b>Unit #</b> ${esc(unitNumber)}</td><td><b>Date</b> ${fmtDate(insp.inspected_at)}</td><td><b>ABS equipped</b> ${yn(insp.abs_equipped)}</td></tr>
       <tr><td><b>Year</b> ${esc(insp.trailer_year)}</td><td colspan="2"><b>Make</b> ${esc(insp.trailer_make)}</td></tr>`;

  const body = isTractor
    ? `<h2>Walk around / in cab</h2>${checklistTable(TRACTOR_WALKAROUND_ITEMS, saved, "Fail")}
       <h2>Tires &mdash; tread depth &amp; air pressure</h2>${tireTable(TRACTOR_TIRE_POSITIONS, insp.tire_grid, true, "Reading")}
       <h2>Brakes &mdash; pad &amp; adjustment measurement (min 1/4)</h2>${brakeTable(TRACTOR_BRAKE_POSITIONS, insp.brake_grid, true)}
       <h2>Under hood / under truck / misc</h2>${checklistTable(TRACTOR_UNDER_HOOD_TRUCK_ITEMS, saved, "Fail")}
       <h2>Fifth wheel</h2>${checklistTable(TRACTOR_FIFTH_WHEEL_ITEMS, saved, "Fail")}`
    : `<h2>Brake system</h2>${checklistTable(TRAILER_BRAKE_SYSTEM_ITEMS, saved, "Defect")}
       <h2>Inspected components / systems</h2>${checklistTable(TRAILER_CATEGORY_ITEMS, saved, "Defect")}
       <h2>Tire tread depth (32nds)</h2>${tireTable(TRAILER_TIRE_POSITIONS, insp.tire_grid, false, "Tread depth")}
       <h2>Brake lining</h2>${brakeTable(TRAILER_BRAKE_LINING_POSITIONS, insp.brake_grid, false)}`;

  const cert = `<h2>Certification</h2>
    <p class="cert">I certify the above items have been checked and are in safe operating condition in accordance to 49 CFR 393 and 396.</p>
    <table class="kv"><tr><td><b>Failed items repaired/replaced</b> ${yn(insp.failed_items_repaired)}</td>
    ${isTractor ? `<td><b>Re-inspection &amp; passed</b> ${yn(insp.reinspected_and_passed)}</td><td><b>Re-inspection date</b> ${fmtDate(insp.reinspection_date)}</td>` : `<td colspan="2"></td>`}</tr>
    ${!isTractor ? `<tr><td colspan="3"><b>Defective repair/replacement details</b> ${esc(insp.defect_repair_details)}</td></tr>` : ""}</table>`;

  const sig = typeof insp.mechanic_signature_data === "string" && insp.mechanic_signature_data.startsWith("data:image/")
    ? `<img class="sig" src="${insp.mechanic_signature_data}" alt="Mechanic signature" />` : `<div class="sig empty">No signature on file</div>`;
  const signoff = `<h2>Mechanic sign-off</h2>
    <table class="kv"><tr><td><b>Mechanic</b> ${esc(insp.mechanic_name)}</td><td><b>Signed</b> ${insp.mechanic_signed_at ? esc(new Date(insp.mechanic_signed_at).toLocaleString()) : ""}</td></tr></table>${sig}`;

  const facility = isTractor && (insp.service_facility_name || insp.service_facility_address)
    ? `<h2>Service facility</h2><table class="kv"><tr><td><b>Name</b> ${esc(insp.service_facility_name)}</td><td><b>Phone</b> ${esc(insp.service_facility_phone)}</td></tr><tr><td colspan="2"><b>Address</b> ${esc(insp.service_facility_address)}</td></tr></table>` : "";

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(midTripFileName(insp, unitNumber))}</title>
<style>
  @page { margin: 0.5in; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #1a1a1a; margin: 0; padding: 20px 24px 28px; font-size: 12px; background: #fff; }
  .brandbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-bottom: 10px; border-bottom: 3px solid #EB2127; margin-bottom: 4px; }
  .brandbar img { height: 54px; width: auto; display: block; }
  .brandbar .title { text-align: right; }
  h1 { font-size: 17px; margin: 0 0 2px; color: #223B62; letter-spacing: .01em; }
  .subtitle { font-size: 11.5px; color: #555; margin-bottom: 4px; }
  h2 { font-size: 11.5px; text-transform: uppercase; letter-spacing: .08em; color: #fff; background: #223B62; border: 1px solid #223B62; padding: 5px 8px; margin: 16px 0 0; break-after: avoid; }
  table { width: 100%; border-collapse: collapse; }
  table.head td, table.kv td { border: 1px solid #c3cbd8; padding: 5px 8px; }
  table.head td b, table.kv td b { color: #223B62; }
  table.kv { margin-top: 0; }
  table.grid th { text-align: left; font-size: 10.5px; text-transform: uppercase; letter-spacing: .04em; color: #1155A1; background: #eef3fa; border: 1px solid #cfd6df; padding: 4px 8px; }
  table.grid td { border: 1px solid #cfd6df; padding: 4px 8px; vertical-align: top; }
  td.item { width: 46%; }
  .sub { font-size: 10px; color: #666; margin-top: 1px; line-height: 1.3; }
  td.c, th.c { width: 54px; text-align: center; }
  td.note { color: #444; }
  tr { break-inside: avoid; }
  tr.flag td { background: #fdeceb; }
  .box { display: inline-block; width: 15px; height: 15px; border: 1.5px solid #555; border-radius: 2px; line-height: 12px; text-align: center; font-size: 13px; font-weight: bold; vertical-align: middle; background: #fff; }
  .box.on.good { border-color: #1a7a3c; color: #1a7a3c; }
  .box.on.bad { border-color: #b02a2a; color: #b02a2a; background: #fff; }
  .banner { font-weight: bold; padding: 7px 10px; border-radius: 3px; margin: 8px 0 10px; letter-spacing: .03em; }
  .banner.bad { background: #fdeceb; color: #9c1f1f; border: 1px solid #e3a9a6; }
  .banner.good { background: #e7f4ec; color: #1a6a38; border: 1px solid #a9d3b8; }
  .cert { margin: 8px 2px; }
  .sig { display: block; max-width: 280px; max-height: 110px; border: 1px solid #cfd6df; margin-top: 8px; background: #fff; }
  .sig.empty { padding: 14px; color: #777; font-size: 11px; max-width: 280px; }
  .foot { margin-top: 14px; font-size: 10.5px; color: #666; }
</style></head><body>
<div class="brandbar">
  <img src="${CLG_LOGO_DATA_URI}" alt="CLG Transportation" />
  <div class="title">
    <h1>${isTractor ? "Tractor" : "Trailer"} Mid-Trip PM Safety Check</h1>
    <div class="subtitle">Filed ${insp.filed_at ? esc(new Date(insp.filed_at).toLocaleString()) : fmtDate(insp.inspected_at)}${insp.filed_by ? ` by ${esc(insp.filed_by)}` : ""}</div>
  </div>
</div>
${banner}
<table class="head">${header}</table>
${body}
${cert}
${signoff}
${facility}
<div class="foot">CLG Transportation &middot; Printed from CLGOS. &#10003; = OK, &#10007; = ${isTractor ? "Fail" : "Defect"}. Rows shaded red were flagged at inspection.</div>
</body></html>`;
}

// Opens the form in a new tab and brings up the print dialog (Save as PDF from there).
export function printMidTripForm(insp, unitNumber) {
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(midTripFormHtml(insp, unitNumber));
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 250);
}
