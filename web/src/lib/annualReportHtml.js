// Printable / viewable CLG Annual Vehicle Inspection Report (49 CFR Part 396), as one
// self-contained HTML document: shown on screen in an iframe and printed / saved as a PDF from
// the same markup (same approach as midTripFormHtml.js). Laid out like the standard annual
// vehicle inspection report: vehicle history record, motor carrier / inspector / vehicle
// identification block, the 16 components sections in three columns with OK / Needs repair /
// Repaired date marks, the marking instructions, and the certification.
//
// Inspections filed before the full report existed (report_version 1) only have the earlier
// 12-item summary result, so they are printed as that summary and clearly labelled as such --
// the sub-item lines are never filled in for them.

import { ANNUAL_REPORT_SECTIONS, QUALIFICATION_STATEMENT, CERTIFICATION_STATEMENT, MARKING_INSTRUCTIONS, VEHICLE_TYPES, VEHICLE_ID_TYPES, reportItemsNeedingRepair, reportItemsOutstanding } from "./annualReportItems";
import { TRACTOR_ITEMS, TRAILER_ITEMS } from "./annualInspectionItems";
import { CLG_LOGO_DATA_URI } from "./clgLogoDataUri";

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtDate(d) {
  if (!d) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : esc(d);
}

function shortDate(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d ?? "");
  return m ? `${m[2]}/${m[3]}/${m[1].slice(2)}` : "";
}

const check = (on, tone = "") => `<span class="cb${on ? ` on ${tone}` : ""}">${on ? "&#10003;" : ""}</span>`;

// Suggested file name for Print / Save as PDF (also the page <title>).
export function annualReportFileName(insp, unitNumber) {
  const clean = (v) => String(v ?? "").replace(/[\\/:*?"<>|]+/g, "-").trim();
  return `Annual Inspection - ${clean(unitNumber) || "Unit"} - ${clean(insp.inspected_at) || "no date"}`;
}

function sectionBlock(section, results) {
  const rows = section.items.map((item) => {
    const r = results?.[item.key] ?? {};
    const ok = r.status === "ok";
    const bad = r.status === "needs_repair";
    const na = r.status === "na";
    return `<tr class="${bad ? (r.repaired_date ? "fixed" : "flag") : ""}">
      <td class="m">${ok ? `<span class="mk good">&#10003;</span>` : na ? `<span class="mk na">NA</span>` : ""}</td>
      <td class="m r">${bad ? `<span class="mk bad">&#10007;</span>` : ""}</td>
      <td class="m d">${bad ? shortDate(r.repaired_date) : ""}</td>
      <td class="t">${esc(item.label)}</td></tr>`;
  }).join("");
  return `<div class="sec"><div class="sech">${section.n}. ${esc(section.title.toUpperCase())}</div><table class="items">${rows}</table></div>`;
}

function freeTextSection(section, text) {
  const lines = String(text ?? "").trim();
  return `<div class="sec"><div class="sech">${section.n}. ${esc(section.title.toUpperCase())}</div>
    <div class="other"><div class="otherp">${esc(section.prompt)}</div>${lines ? `<div class="othert">${esc(lines)}</div>` : ""}
    <div class="rule"></div><div class="rule"></div><div class="rule"></div></div></div>`;
}

function legacyBody(insp) {
  const items = insp.unit_type === "Trailer" ? TRAILER_ITEMS : TRACTOR_ITEMS;
  const results = insp.item_results ?? {};
  const rows = items.map((i) => {
    const v = results[i.key];
    return `<tr class="${v === false ? "flag" : ""}"><td class="t">${esc(i.label)}<div class="sub">${esc(i.sublabel)}</div></td>
      <td class="c">${check(v === true, "good")}</td><td class="c">${check(v === false, "bad")}</td></tr>`;
  }).join("");
  return `<div class="legacy">This inspection was filed on CLGOS's earlier summary checklist (12 items), before the full 49 CFR Part 396 report was added. Only the summary result below was recorded; the individual lines of each section were not.</div>
    <table class="grid"><thead><tr><th>Item</th><th class="c">OK</th><th class="c">Defect</th></tr></thead><tbody>${rows}</tbody></table>
    ${insp.notes ? `<h3>Notes</h3><div class="notes">${esc(insp.notes)}</div>` : ""}`;
}

export function annualReportHtml(insp, unit) {
  const unitNumber = unit?.number ?? "";
  const v2 = (insp.report_version ?? 1) >= 2;
  const results = insp.report_results ?? {};
  const needRepair = v2 ? reportItemsNeedingRepair(results) : [];
  const outstanding = v2 ? reportItemsOutstanding(results) : [];

  let banner;
  if (!v2) {
    const bad = Object.values(insp.item_results ?? {}).filter((x) => x === false).length;
    banner = bad > 0 ? `<div class="banner bad">${bad} item${bad === 1 ? "" : "s"} marked as a defect at inspection</div>` : `<div class="banner good">All summary items OK</div>`;
  } else if (outstanding.length > 0) {
    banner = `<div class="banner bad">NOT CERTIFIED &mdash; ${outstanding.length} item${outstanding.length === 1 ? "" : "s"} still need${outstanding.length === 1 ? "s" : ""} repair</div>`;
  } else if (insp.certification_statement_accepted) {
    banner = `<div class="banner good">CERTIFIED PASSED${needRepair.length > 0 ? ` &mdash; ${needRepair.length} item${needRepair.length === 1 ? "" : "s"} repaired` : ""}</div>`;
  } else {
    banner = `<div class="banner bad">NOT CERTIFIED</div>`;
  }

  const vType = VEHICLE_TYPES.map((t) => `<span class="opt">${check(insp.vehicle_type === t.value)} ${esc(t.label)}${t.value === "other" && insp.vehicle_type === "other" && insp.vehicle_type_other ? `: ${esc(insp.vehicle_type_other)}` : ""}</span>`).join(" ");
  const vId = VEHICLE_ID_TYPES.map((t) => `<span class="opt">${check(insp.vehicle_id_type === t.value)} ${esc(t.label)}</span>`).join(" ");

  const head = `
  <table class="info">
    <tr><td colspan="2" class="lbl">Motor carrier operator<div class="val">${esc(insp.motor_carrier_name)}</div></td>
        <td colspan="2" class="lbl">Inspector's name (print or type)<div class="val">${esc(insp.inspector_name)}</div></td></tr>
    <tr><td colspan="2" class="lbl">Address<div class="val">${esc(insp.motor_carrier_address)}</div></td>
        <td colspan="2" class="lbl">${esc(QUALIFICATION_STATEMENT)}<div class="val">${check(insp.inspector_qualified === true, "good")} Yes</div></td></tr>
    <tr><td colspan="2" class="lbl">City, state, zip code<div class="val">${esc(insp.motor_carrier_city_state_zip)}</div></td>
        <td colspan="2" class="lbl">Vehicle identification (&#10003; and complete)<div class="val">${vId}<br/>${esc(insp.vehicle_id_value)}</div></td></tr>
    <tr><td colspan="2" class="lbl">Vehicle type<div class="val">${vType}</div></td>
        <td colspan="2" class="lbl">Inspection agency/location (optional)<div class="val">${esc(insp.inspection_location)}</div></td></tr>
  </table>`;

  const colHead = `<div class="colh"><span class="h1">OK</span><span class="h2">Fix</span><span class="h3">Repaired</span><span class="h4">Item</span></div>`;
  const col = (ns) => colHead + ANNUAL_REPORT_SECTIONS.filter((s) => ns.includes(s.n)).map((s) => (s.freeText ? freeTextSection(s, insp.other_conditions) : sectionBlock(s, results))).join("");
  const components = `
  <div class="comph">VEHICLE COMPONENTS INSPECTED</div>
  <div class="cols">
    <div class="col">${col([1, 2, 3, 4, 5])}</div>
    <div class="col">${col([6, 7, 8, 9, 10, 11])}</div>
    <div class="col">${col([12, 13, 14, 15, 16])}</div>
  </div>
  <div class="instr">${esc(MARKING_INSTRUCTIONS)}</div>`;

  const sig = typeof insp.inspector_signature_data === "string" && insp.inspector_signature_data.startsWith("data:image/")
    ? `<img class="sig" src="${insp.inspector_signature_data}" alt="Inspector signature" />` : `<div class="sig empty">No signature on file</div>`;

  const cert = `
  <div class="cert">
    <div class="certt"><b>CERTIFICATION:</b> ${esc(CERTIFICATION_STATEMENT).toUpperCase()}</div>
    <table class="info"><tr><td class="lbl">Inspector<div class="val">${esc(insp.inspector_name)}</div></td>
      <td class="lbl">Signed<div class="val">${insp.inspector_signed_at ? esc(new Date(insp.inspector_signed_at).toLocaleString()) : ""}</div></td>
      <td class="lbl">Certified<div class="val">${check(insp.certification_statement_accepted === true, "good")} ${insp.certification_statement_accepted ? "Yes" : "No"}</div></td></tr></table>
    ${sig}
  </div>`;

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(annualReportFileName(insp, unitNumber))}</title>
<style>
  @page { margin: 0.4in; }
  * { box-sizing: border-box; }
  body { font-family: Arial, Helvetica, sans-serif; color: #1a1a1a; margin: 0; padding: 18px 22px 26px; font-size: 11px; background: #fff; }
  .brandbar { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-bottom: 8px; border-bottom: 3px solid #EB2127; margin-bottom: 8px; }
  .brandbar img { height: 50px; width: auto; display: block; }
  h1 { font-size: 17px; margin: 0; color: #223B62; letter-spacing: .01em; text-align: right; }
  .subtitle { font-size: 10.5px; color: #555; text-align: right; margin-top: 2px; }
  .hist { width: 100%; border-collapse: collapse; margin: 6px 0; }
  .hist th { background: #223B62; color: #fff; font-size: 10.5px; letter-spacing: .08em; padding: 4px; text-transform: uppercase; }
  .hist td { border: 1px solid #c3cbd8; padding: 5px 8px; font-size: 11px; }
  .hist td b { color: #223B62; font-size: 9.5px; text-transform: uppercase; letter-spacing: .04em; display: block; }
  table.info { width: 100%; border-collapse: collapse; margin: 6px 0; }
  table.info td.lbl { border: 1px solid #c3cbd8; padding: 4px 8px 6px; font-size: 9px; text-transform: uppercase; letter-spacing: .03em; color: #223B62; vertical-align: top; width: 25%; }
  table.info .val { font-size: 12px; text-transform: none; letter-spacing: 0; color: #1a1a1a; margin-top: 3px; min-height: 15px; }
  .opt { display: inline-block; margin-right: 8px; }
  .cb { display: inline-block; width: 12px; height: 12px; border: 1.5px solid #555; border-radius: 2px; line-height: 9px; text-align: center; font-size: 11px; font-weight: bold; vertical-align: middle; background: #fff; }
  .cb.on.good { border-color: #1a7a3c; color: #1a7a3c; } .cb.on.bad { border-color: #b02a2a; color: #b02a2a; }
  .banner { font-weight: bold; padding: 6px 10px; border-radius: 3px; margin: 6px 0; letter-spacing: .03em; font-size: 11.5px; }
  .banner.bad { background: #fdeceb; color: #9c1f1f; border: 1px solid #e3a9a6; } .banner.good { background: #e7f4ec; color: #1a6a38; border: 1px solid #a9d3b8; }
  .comph { background: #EB2127; color: #fff; text-align: center; font-weight: bold; letter-spacing: .08em; padding: 5px; font-size: 12px; margin-top: 8px; }
  .colh { display: flex; background: #eef3fa; border-bottom: 1px solid #c3cbd8; font-size: 7px; font-weight: bold; color: #1155A1; text-transform: uppercase; letter-spacing: .02em; }
  .colh span { padding: 3px 2px; text-align: center; border-right: 1px solid #c3cbd8; } .colh .h1, .colh .h2 { width: 20px; } .colh .h3 { width: 42px; } .colh .h4 { flex: 1; border-right: 0; }
  .cols { display: flex; gap: 0; align-items: flex-start; border: 1px solid #c3cbd8; border-top: 0; }
  .col { flex: 1; min-width: 0; border-right: 1px solid #c3cbd8; } .col:last-child { border-right: 0; }
  .sec { break-inside: avoid; }
  .sech { background: #223B62; color: #fff; font-weight: bold; font-size: 9.5px; letter-spacing: .06em; padding: 3px 6px; }
  table.items { width: 100%; border-collapse: collapse; }
  table.items td { border-bottom: 1px solid #e3e7ee; padding: 2px 3px; vertical-align: top; font-size: 9.6px; line-height: 1.25; }
  td.m { width: 20px; text-align: center; border-right: 1px solid #e3e7ee; } td.m.r { background: #fdf3f3; } td.m.d { width: 42px; font-size: 8.5px; background: #fdf3f3; }
  .mk { font-weight: bold; } .mk.good { color: #1a7a3c; } .mk.bad { color: #b02a2a; } .mk.na { color: #666; font-size: 8px; }
  tr.flag td { background: #fdeceb; } tr.fixed td.t { background: #fffbea; }
  .other { padding: 4px 6px 8px; font-size: 9.6px; } .otherp { margin-bottom: 4px; } .othert { white-space: pre-wrap; margin-bottom: 4px; font-size: 10.5px; }
  .rule { border-bottom: 1px solid #555; height: 16px; }
  .instr { font-size: 9px; color: #9c1f1f; text-align: center; margin: 5px 0; letter-spacing: .02em; }
  .cert { margin-top: 8px; border-top: 2px solid #223B62; padding-top: 6px; }
  .certt { font-size: 11px; letter-spacing: .02em; margin-bottom: 4px; }
  .sig { display: block; max-width: 250px; max-height: 90px; border: 1px solid #c3cbd8; margin-top: 6px; background: #fff; }
  .sig.empty { padding: 12px; color: #777; font-size: 10.5px; }
  .foot { margin-top: 10px; font-size: 9.5px; color: #666; }
  .legacy { background: #fff8e1; border: 1px solid #ecd48a; padding: 7px 10px; font-size: 11px; margin: 8px 0; }
  table.grid { width: 100%; border-collapse: collapse; } table.grid th { text-align: left; font-size: 10px; text-transform: uppercase; color: #1155A1; background: #eef3fa; border: 1px solid #c3cbd8; padding: 4px 8px; }
  table.grid td { border: 1px solid #c3cbd8; padding: 4px 8px; vertical-align: top; } td.c, th.c { width: 54px; text-align: center; } .sub { font-size: 9.5px; color: #666; }
  h3 { font-size: 11px; text-transform: uppercase; color: #223B62; margin: 12px 0 4px; } .notes { white-space: pre-wrap; }
  tr { break-inside: avoid; }
</style></head><body>
<div class="brandbar">
  <img src="${CLG_LOGO_DATA_URI}" alt="CLG Transportation" />
  <div><h1>Annual Vehicle Inspection Report</h1>
  <div class="subtitle">Filed ${insp.filed_at ? esc(new Date(insp.filed_at).toLocaleString()) : fmtDate(insp.inspected_at)}${insp.filed_by ? ` by ${esc(insp.filed_by)}` : ""}</div></div>
</div>
${banner}
<table class="hist"><tr><th colspan="3">Vehicle history record</th></tr>
  <tr><td><b>Report number</b>${esc(insp.report_number)}</td><td><b>Fleet unit number</b>${esc(unitNumber)}</td><td><b>Date</b>${fmtDate(insp.inspected_at)}</td></tr></table>
${v2 ? `${head}${components}${cert}` : `${legacyBody(insp)}${cert}`}
<div class="foot">CLG Transportation &middot; Printed from CLGOS &middot; Inspection standards: 49 CFR Part 396, Appendix A. &#10003; OK &nbsp; &#10007; Needs repair &nbsp; NA Does not apply.</div>
</body></html>`;
}

export function printAnnualReport(insp, unit) {
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(annualReportHtml(insp, unit));
  win.document.close();
  win.focus();
  setTimeout(() => win.print(), 250);
}
