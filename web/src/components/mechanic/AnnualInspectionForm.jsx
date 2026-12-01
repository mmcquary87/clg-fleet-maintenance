import { useEffect, useState } from "react";
import { ChevronLeft, Loader2 } from "lucide-react";
import { Card, Field, Input, Select, Button, Alert } from "../../ds";
import { supabase } from "../../lib/supabaseClient";
import { useAuth } from "../../hooks/useAuth";
import { useProfile } from "../../hooks/useProfile";
import { useIsMobile } from "../../hooks/useIsMobile";
import {
  ANNUAL_REPORT_SECTIONS, ALL_REPORT_ITEMS, ANNUAL_REPORT_VERSION, STATUS_OK, STATUS_REPAIR, STATUS_NA,
  QUALIFICATION_STATEMENT, CERTIFICATION_STATEMENT, MARKING_INSTRUCTIONS, VEHICLE_TYPES, VEHICLE_ID_TYPES,
  reportItemsNeedingRepair, reportItemsOutstanding, reportUnmarkedItems,
} from "../../lib/annualReportItems";
import { nextDueDate } from "../../lib/maintenanceSchedule";
import PhotoCapture from "../shared/PhotoCapture";
import SignaturePad from "../shared/SignaturePad";
import ChargebackDriverPicker from "../shared/ChargebackDriverPicker";

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function moneyFmt(n) {
  return n == null ? "—" : `$${Number(n).toFixed(2)}`;
}

function pillStyle(active, tone) {
  const activeBg = tone === "bad" ? "var(--clg-scarlet)" : tone === "na" ? "var(--clg-pewter, #6b7a90)" : "var(--clg-navy)";
  return {
    border: "1px solid " + (active ? activeBg : "var(--clg-border-default)"),
    background: active ? activeBg : "#fff",
    color: active ? "#fff" : "var(--clg-text-muted)",
    borderRadius: "var(--clg-radius-sm)", padding: "6px 12px", fontSize: 12, fontWeight: 700,
    cursor: "pointer", flexShrink: 0,
  };
}

// One line of the Annual Vehicle Inspection Report: OK / Needs repair / N/A, plus the date it was
// repaired once a Needs-repair line has been fixed.
function ReportRow({ item, value, onChange }) {
  const status = value?.status ?? null;
  const set = (patch) => onChange({ ...(value ?? {}), ...patch });
  return (
    <div style={{ padding: "9px 0", borderBottom: "1px solid var(--clg-border-subtle)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <div style={{ minWidth: 0, borderLeft: status === STATUS_REPAIR ? "3px solid var(--clg-scarlet)" : "3px solid transparent", paddingLeft: 8 }}>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--clg-text-heading)" }}>{item.label}</div>
        </div>
        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
          <button type="button" aria-label={`${item.label}: OK`} onClick={() => set({ status: STATUS_OK, repaired_date: null })} style={pillStyle(status === STATUS_OK, "good")}>OK</button>
          <button type="button" aria-label={`${item.label}: Needs repair`} onClick={() => set({ status: STATUS_REPAIR })} style={pillStyle(status === STATUS_REPAIR, "bad")}>Needs repair</button>
          <button type="button" aria-label={`${item.label}: N/A`} onClick={() => set({ status: STATUS_NA, repaired_date: null })} style={pillStyle(status === STATUS_NA, "na")}>N/A</button>
        </div>
      </div>
      {status === STATUS_REPAIR && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "8px 0 0 11px", fontSize: 12, color: "var(--clg-text-muted)" }}>
          Repaired date (if already fixed)
          <Input type="date" value={value?.repaired_date ?? ""} onChange={(e) => set({ repaired_date: e.target.value || null })} style={{ width: 160, padding: "6px 8px", fontSize: 12 }} />
        </div>
      )}
    </div>
  );
}

// Mechanic-facing filing form for the DOT Annual Inspection (49 CFR 396.17),
// the counterpart to TractorInspectionForm's own hand-off inspection and
// MidTripInspectionForm -- those are filed, this one wasn't (only a
// read-side compliance dashboard existed, AnnualInspectionComplianceView).
// Checklist item set depends on unit_type (see annualInspectionItems.js)
// since a truck tractor and a trailer are inspected against different
// Appendix A systems. Filing updates units.last_annual_inspection_date
// (the same field AnnualInspectionComplianceView and the Service tab's
// MilestoneRow already read via ANNUAL_INSPECTION_INTERVAL_DAYS) and raises
// a work order for every item marked Defect, same as TractorInspectionForm.
export default function AnnualInspectionForm({ onCancel, onFiled }) {
  const { session } = useAuth();
  const { profile } = useProfile(session?.user?.id);
  const isMobile = useIsMobile();

  const [unitNumber, setUnitNumber] = useState("");
  const [unitId, setUnitId] = useState(null);
  const [unitType, setUnitType] = useState("Truck");
  const [reportNumber, setReportNumber] = useState("");
  const [carrierName, setCarrierName] = useState("CLG Transportation LLC");
  const [carrierAddress, setCarrierAddress] = useState("4100 Southpoint Dr E, Ste 3");
  const [carrierCityStateZip, setCarrierCityStateZip] = useState("Jacksonville, FL 32216");
  const [inspectorQualified, setInspectorQualified] = useState(false);
  const [vehicleIdType, setVehicleIdType] = useState("vin");
  const [vehicleIdValue, setVehicleIdValue] = useState("");
  const [vehicleType, setVehicleType] = useState("tractor");
  const [vehicleTypeOther, setVehicleTypeOther] = useState("");
  const [inspectionLocation, setInspectionLocation] = useState("");
  const [otherConditions, setOtherConditions] = useState("");
  const [unitNotFound, setUnitNotFound] = useState(false);
  const [looking, setLooking] = useState(false);
  const [inspectedAt, setInspectedAt] = useState(todayIso());
  const [odometer, setOdometer] = useState("");
  const [reportResults, setReportResults] = useState({});
  const [notes, setNotes] = useState("");
  const [inspectorName, setInspectorName] = useState(profile?.full_name || "");
  const [signatureData, setSignatureData] = useState(null);
  const [certified, setCertified] = useState(false);
  const [photos, setPhotos] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [isChargeback, setIsChargeback] = useState(false);
  const [chargebackDriver, setChargebackDriver] = useState("");
  const [chargebackDriverId, setChargebackDriverId] = useState(null);
  const [feeAmount, setFeeAmount] = useState(null);

  useEffect(() => {
    supabase.from("app_settings").select("annual_inspection_chargeback_amount").single().then(({ data }) => {
      setFeeAmount(data?.annual_inspection_chargeback_amount ?? null);
    });
  }, []);

  const setItem = (key) => (value) => setReportResults((r) => ({ ...r, [key]: value }));
  const markAll = (keys, status) => setReportResults((r) => {
    const next = { ...r };
    keys.forEach((k) => { next[k] = { status, repaired_date: null }; });
    return next;
  });
  const needsRepair = reportItemsNeedingRepair(reportResults);
  const outstanding = reportItemsOutstanding(reportResults);
  const unmarked = reportUnmarkedItems(reportResults);
  const hasOtherConditions = otherConditions.trim() !== "";
  // The certification ("this vehicle has passed all the inspection items") can only be signed when
  // nothing is still waiting on repair; otherwise the report is filed as not certified.
  const mustCertify = outstanding.length === 0 && !hasOtherConditions;
  const projectedNextDue = nextDueDate(inspectedAt, 364);
  const canFile = unitId && inspectorName.trim() && signatureData && inspectorQualified && unmarked.length === 0 && (!mustCertify || certified);
  const missingChargebackDriver = isChargeback && !chargebackDriver.trim();
  const failed = outstanding; // items that raise a work order on filing

  const lookupUnit = async () => {
    const number = unitNumber.trim();
    if (!number) return;
    setLooking(true);
    setUnitId(null);
    const { data } = await supabase.from("units").select("id, number, type, vin, plate_number").ilike("number", number).maybeSingle();
    setUnitId(data?.id ?? null);
    setUnitNotFound(!data);
    if (data) {
      setUnitType(data.type === "Trailer" ? "Trailer" : "Truck");
      setVehicleType(data.type === "Trailer" ? "trailer" : "tractor");
      if (data.vin) { setVehicleIdType("vin"); setVehicleIdValue(data.vin); }
      else if (data.plate_number) { setVehicleIdType("lic_plate"); setVehicleIdValue(data.plate_number); }
    }
    setLooking(false);
  };

  const save = async (status) => {
    if (!unitId) { setError("Look up a real unit number first."); return; }
    if (status === "filed" && missingChargebackDriver) { setError("Enter who the annual inspection fee is billed to."); return; }
    setSaving(true);
    setError(null);
    try {
      const now = new Date().toISOString();
      const { data: inspection, error: err } = await supabase
        .from("annual_inspections")
        .insert({
          unit_id: unitId,
          unit_type: unitType,
          status,
          inspected_at: inspectedAt,
          odometer: odometer.trim() === "" ? null : Number(odometer),
          report_version: ANNUAL_REPORT_VERSION,
          report_results: reportResults,
          report_number: reportNumber.trim() || null,
          motor_carrier_name: carrierName.trim() || null,
          motor_carrier_address: carrierAddress.trim() || null,
          motor_carrier_city_state_zip: carrierCityStateZip.trim() || null,
          inspector_qualified: inspectorQualified,
          vehicle_id_type: vehicleIdType,
          vehicle_id_value: vehicleIdValue.trim() || null,
          vehicle_type: vehicleType,
          vehicle_type_other: vehicleType === "other" ? (vehicleTypeOther.trim() || null) : null,
          inspection_location: inspectionLocation.trim() || null,
          other_conditions: otherConditions.trim() || null,
          notes: notes.trim() || null,
          inspector_name: inspectorName.trim() || null,
          inspector_signature_name: inspectorName.trim() || null,
          inspector_signature_data: signatureData,
          inspector_signed_at: signatureData ? now : null,
          certification_statement_accepted: mustCertify && certified,
          filed_by: status === "filed" ? (profile?.full_name || session?.user?.email || null) : null,
          filed_at: status === "filed" ? now : null,
        })
        .select("id")
        .single();
      if (err) throw err;

      for (const p of photos) {
        const path = `${unitId}/annual-inspections/${inspection.id}/${crypto.randomUUID()}-${p.file.name}`;
        const { error: uploadErr } = await supabase.storage.from("unit-documents").upload(path, p.file);
        if (uploadErr) throw uploadErr;
        const { error: docErr } = await supabase.from("unit_documents").insert({
          unit_id: unitId, annual_inspection_id: inspection.id, doc_type: "annual_inspection_photo",
          storage_path: path, file_name: p.file.name, uploaded_by: session?.user?.id ?? null,
        });
        if (docErr) throw docErr;
      }

      let raisedCount = 0;
      if (status === "filed") {
        const sectionOf = (item) => ALL_REPORT_ITEMS.find((i) => i.key === item.key)?.section;
        const woRows = failed.map((item) => {
          const sec = sectionOf(item);
          return {
            unit_id: unitId,
            category: sec?.category ?? "General Repair",
            complaint: `${sec ? `${sec.n}. ${sec.title} — ` : ""}${item.label} — marked as needing repair on the annual inspection`,
            severity: "Urgent",
            status: "Open",
            intake_source: "manual",
            source: "manual",
            date_opened: inspectedAt,
            annual_inspection_id: inspection.id,
          };
        });
        if (hasOtherConditions) {
          woRows.push({
            unit_id: unitId, category: "General Repair",
            complaint: `Other condition noted on the annual inspection: ${otherConditions.trim()}`,
            severity: "Urgent", status: "Open", intake_source: "manual", source: "manual",
            date_opened: inspectedAt, annual_inspection_id: inspection.id,
          });
        }
        if (woRows.length > 0) {
          const { error: woErr } = await supabase.from("work_orders").insert(woRows);
          if (woErr) throw woErr;
          raisedCount = woRows.length;
        }
        const { error: unitErr } = await supabase.from("units").update({ last_annual_inspection_date: inspectedAt }).eq("id", unitId);
        if (unitErr) throw unitErr;

        // Flat annual-inspection fee, same mechanism as MidTripInspectionForm's
        // mid-trip fee: always recorded as its own Closed work order (Spend/
        // Cost-per-mile reporting), optionally billed back to a driver via the
        // existing is_chargeback/chargeback_driver_id fields rather than a
        // parallel ledger. No vendor -- it's an in-house fee, not a repair.
        const { error: feeErr } = await supabase.from("work_orders").insert({
          unit_id: unitId,
          category: "DOT Inspection",
          description: "Annual (DOT) inspection fee",
          cost: feeAmount ?? 0,
          status: "Closed",
          date_opened: inspectedAt,
          date_closed: inspectedAt,
          intake_source: "manual",
          source: "manual",
          is_chargeback: isChargeback,
          chargeback_driver_name: isChargeback ? (chargebackDriver.trim() || null) : null,
          chargeback_driver_id: isChargeback ? chargebackDriverId : null,
          annual_inspection_id: inspection.id,
        });
        if (feeErr) throw feeErr;
      }

      onFiled(inspection.id, raisedCount);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ maxWidth: 1000, margin: "0 auto", padding: "24px 16px 80px" }}>
      <button onClick={onCancel} style={{ display: "flex", alignItems: "center", gap: 6, background: "none", border: "none", cursor: "pointer", color: "var(--clg-royal)", marginBottom: 16, fontSize: 13 }}>
        <ChevronLeft size={16} /> Back to queue
      </button>

      <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 22, color: "var(--clg-navy)", marginBottom: 4 }}>
        Annual Vehicle Inspection Report
      </div>
      <div style={{ fontSize: 13.5, color: "var(--clg-text-muted)", marginBottom: 20 }}>
        Minimum periodic inspection per 49 CFR Part 396, Appendix A. Mark every line OK, Needs repair or N/A.
        Anything marked Needs repair (without a repaired date) becomes a work order when the report is filed.
      </div>

      {error && <Alert tone="critical" title="Couldn't save" style={{ marginBottom: 16 }}>{error}</Alert>}

      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 320px", gap: 20, alignItems: "start" }}>
        <div>
          <Card style={{ marginBottom: 16 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 14 }}>
              <Field label="Unit #" required>
                <div style={{ display: "flex", gap: 6 }}>
                  <Input value={unitNumber} onChange={(e) => setUnitNumber(e.target.value)} onBlur={lookupUnit} placeholder="e.g. 3307" />
                  {looking && <Loader2 size={16} className="spin" style={{ alignSelf: "center", color: "var(--clg-text-muted)" }} />}
                </div>
                {unitNotFound && <div style={{ fontSize: 11.5, color: "var(--clg-scarlet)", marginTop: 4 }}>No unit found with that number.</div>}
              </Field>
              <Field label="Unit type">
                <Select
                  value={unitType}
                  onChange={(e) => setUnitType(e.target.value)}
                  options={[{ value: "Truck", label: "Truck / tractor" }, { value: "Trailer", label: "Trailer" }]}
                />
              </Field>
              <Field label="Date"><Input type="date" value={inspectedAt} onChange={(e) => setInspectedAt(e.target.value)} /></Field>
              <Field label="Odometer"><Input type="number" value={odometer} onChange={(e) => setOdometer(e.target.value)} placeholder="mi" /></Field>
              <Field label="Report number"><Input value={reportNumber} onChange={(e) => setReportNumber(e.target.value)} placeholder="Optional" /></Field>
            </div>
          </Card>

          <Card style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)", marginBottom: 10 }}>
              Motor carrier, inspector &amp; vehicle
            </div>
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 14 }}>
              <Field label="Motor carrier operator"><Input value={carrierName} onChange={(e) => setCarrierName(e.target.value)} /></Field>
              <Field label="Inspector's name (print or type)" required><Input value={inspectorName} onChange={(e) => setInspectorName(e.target.value)} placeholder="Print name" /></Field>
              <Field label="Address"><Input value={carrierAddress} onChange={(e) => setCarrierAddress(e.target.value)} /></Field>
              <Field label="City, state, zip code"><Input value={carrierCityStateZip} onChange={(e) => setCarrierCityStateZip(e.target.value)} /></Field>
              <Field label="Vehicle identification">
                <div style={{ display: "flex", gap: 6 }}>
                  <div style={{ width: 150, flexShrink: 0 }}>
                    <Select value={vehicleIdType} onChange={(e) => setVehicleIdType(e.target.value)} options={VEHICLE_ID_TYPES} />
                  </div>
                  <Input value={vehicleIdValue} onChange={(e) => setVehicleIdValue(e.target.value)} placeholder="Complete" />
                </div>
              </Field>
              <Field label="Vehicle type">
                <div style={{ display: "flex", gap: 6 }}>
                  <div style={{ width: 150, flexShrink: 0 }}>
                    <Select value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} options={VEHICLE_TYPES} />
                  </div>
                  {vehicleType === "other" && <Input value={vehicleTypeOther} onChange={(e) => setVehicleTypeOther(e.target.value)} placeholder="Describe" />}
                </div>
              </Field>
              <Field label="Inspection agency / location (optional)" style={isMobile ? undefined : { gridColumn: "1 / -1" }}>
                <Input value={inspectionLocation} onChange={(e) => setInspectionLocation(e.target.value)} />
              </Field>
            </div>
            <label style={{ display: "flex", alignItems: "flex-start", gap: 10, marginTop: 14, padding: 12, background: "var(--clg-surface-subtle)", borderRadius: "var(--clg-radius-sm)", cursor: "pointer" }}>
              <input type="checkbox" checked={inspectorQualified} onChange={(e) => setInspectorQualified(e.target.checked)} style={{ marginTop: 3, width: 16, height: 16, flexShrink: 0 }} />
              <span style={{ fontSize: 12.5, color: "var(--clg-text-body)" }}>
                {QUALIFICATION_STATEMENT} <strong>Yes</strong>
              </span>
            </label>
          </Card>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, margin: "4px 2px 10px", flexWrap: "wrap" }}>
            <div style={{ fontSize: 12, color: "var(--clg-text-muted)", maxWidth: 560 }}>{MARKING_INSTRUCTIONS.replace("\u2713 OK, X Needs repair", "OK, Needs repair")}</div>
            <Button size="sm" variant="outline" onClick={() => markAll(ALL_REPORT_ITEMS.filter((i) => !reportResults[i.key]?.status).map((i) => i.key), STATUS_OK)}>
              Mark every unmarked line OK
            </Button>
          </div>
          {ANNUAL_REPORT_SECTIONS.map((section) => (
            <Card key={section.n} style={{ marginBottom: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6, gap: 10 }}>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)" }}>
                  {section.n}. {section.title}
                </div>
                {!section.freeText && (
                  <div style={{ display: "flex", gap: 10 }}>
                    <button type="button" onClick={() => markAll(section.items.map((i) => i.key), STATUS_OK)} style={{ background: "none", border: "none", color: "var(--clg-royal)", fontSize: 11.5, fontWeight: 600, cursor: "pointer", padding: 0 }}>All OK</button>
                    <button type="button" onClick={() => markAll(section.items.map((i) => i.key), STATUS_NA)} style={{ background: "none", border: "none", color: "var(--clg-text-muted)", fontSize: 11.5, fontWeight: 600, cursor: "pointer", padding: 0 }}>All N/A</button>
                  </div>
                )}
              </div>
              {section.freeText ? (
                <>
                  <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 8 }}>{section.prompt}</div>
                  <textarea
                    value={otherConditions}
                    onChange={(e) => setOtherConditions(e.target.value)}
                    rows={3}
                    placeholder="None"
                    style={{
                      width: "100%", boxSizing: "border-box", fontSize: 16, fontFamily: "var(--clg-font-body)",
                      color: "var(--clg-text-body)", background: "var(--clg-surface-page)", border: "1px solid var(--clg-border-default)",
                      borderRadius: "var(--clg-radius-sm)", padding: 14, resize: "vertical",
                    }}
                  />
                  {hasOtherConditions && <div style={{ fontSize: 11.5, color: "var(--clg-scarlet)", marginTop: 6 }}>Raises a work order on filing.</div>}
                </>
              ) : (
                section.items.map((item) => (
                  <ReportRow key={item.key} item={item} value={reportResults[item.key]} onChange={setItem(item.key)} />
                ))
              )}
            </Card>
          ))}

          <Card style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: "var(--clg-navy)", marginBottom: 6 }}>Notes</div>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              placeholder="Anything not captured above"
              style={{
                width: "100%", boxSizing: "border-box", fontSize: 16, fontFamily: "var(--clg-font-body)",
                color: "var(--clg-text-body)", background: "var(--clg-surface-page)", border: "1px solid var(--clg-border-default)",
                borderRadius: "var(--clg-radius-sm)", padding: 14, resize: "vertical",
              }}
            />
          </Card>

          <Card style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 12 }}>
              Document overall condition or any defect called out above.
            </div>
            <PhotoCapture photos={photos} onChange={setPhotos} />
          </Card>

          {unitId && (
            <Card style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)", marginBottom: 10 }}>
                Annual inspection fee
              </div>
              <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 12 }}>
                A flat {moneyFmt(feeAmount)} fee is recorded against this unit's cost for every annual inspection
                filed — truck or trailer, no vendor. Optionally bill it back to a driver below.
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--clg-text-body)", cursor: "pointer", marginBottom: isChargeback ? 12 : 0 }}>
                <input type="checkbox" checked={isChargeback} onChange={(e) => setIsChargeback(e.target.checked)} />
                Charge back to driver
              </label>
              {isChargeback && (
                <Field label="Billed to" required>
                  <ChargebackDriverPicker
                    name={chargebackDriver}
                    onChange={(name, driverId) => { setChargebackDriver(name); setChargebackDriverId(driverId); }}
                  />
                </Field>
              )}
            </Card>
          )}

          <Card>
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--clg-text-brand)", marginBottom: 10 }}>
              Certification
            </div>
            {mustCertify ? (
              <label style={{ display: "flex", alignItems: "flex-start", gap: 10, marginBottom: 14, padding: 12, background: "var(--clg-surface-subtle)", borderRadius: "var(--clg-radius-sm)", cursor: "pointer" }}>
                <input type="checkbox" checked={certified} onChange={(e) => setCertified(e.target.checked)} style={{ marginTop: 3, width: 16, height: 16, flexShrink: 0 }} />
                <span style={{ fontSize: 12.5, color: "var(--clg-text-body)", textTransform: "uppercase" }}>
                  <strong>Certification:</strong> {CERTIFICATION_STATEMENT}
                </span>
              </label>
            ) : (
              <Alert tone="critical" title="Can't be certified yet" style={{ marginBottom: 14 }}>
                {CERTIFICATION_STATEMENT} That can't be signed while {hasOtherConditions && outstanding.length === 0 ? "another condition is noted" : "items are still marked Needs repair without a repaired date"}.
                The report will be filed as <strong>not certified</strong> and the work orders raised below; it still records the inspection.
              </Alert>
            )}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14 }}>
              <Field label="Inspector — print name" required>
                <Input value={inspectorName} onChange={(e) => setInspectorName(e.target.value)} placeholder="Print name" />
              </Field>
              <Field label="Signature" required>
                <SignaturePad value={signatureData} onChange={setSignatureData} />
              </Field>
            </div>
          </Card>
        </div>

        <div style={isMobile ? undefined : { position: "sticky", top: 16 }}>
          <Card style={{ marginBottom: 16, borderTop: "3px solid " + (failed.length > 0 ? "var(--clg-scarlet)" : "var(--clg-royal)") }}>
            {failed.length > 0 ? (
              <>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--clg-scarlet)", marginBottom: 8 }}>
                  Raises {failed.length} work order{failed.length === 1 ? "" : "s"} on filing
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
                  {failed.map((item) => (
                    <div key={item.key} style={{ background: "var(--clg-surface-subtle)", borderRadius: "var(--clg-radius-sm)", padding: "8px 10px" }}>
                      <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--clg-navy)" }}>{item.label}</div>
                      <div style={{ fontSize: 11, color: "var(--clg-text-muted)" }}>Marked as a defect on this inspection</div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div style={{ fontSize: 12.5, color: "var(--clg-text-muted)", marginBottom: 12 }}>Nothing flagged yet.</div>
            )}
            <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginBottom: 4 }}>
              {unmarked.length} line{unmarked.length === 1 ? "" : "s"} still unmarked{needsRepair.length > 0 ? ` · ${needsRepair.length} need${needsRepair.length === 1 ? "s" : ""} repair` : ""}
            </div>
            <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginBottom: 4 }}>
              Next due if filed today: {projectedNextDue}
            </div>
            <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginBottom: 4 }}>
              {canFile ? "Ready to file" : "Every line marked, 396.19 qualification, certification (when no repairs are outstanding), inspector name & signature required to file"}
            </div>
            {unitId && (
              <div style={{ fontSize: 11.5, color: "var(--clg-text-muted)", marginBottom: 14 }}>
                {isChargeback
                  ? (missingChargebackDriver ? "Billed-to driver required" : `Bills ${moneyFmt(feeAmount)} to ${chargebackDriver}`)
                  : `Fee: ${moneyFmt(feeAmount)} to unit cost`}
              </div>
            )}
            <Button
              onClick={() => save("filed")}
              disabled={saving || !canFile || missingChargebackDriver}
              iconLeft={saving ? <Loader2 size={14} className="spin" /> : null}
              style={{ width: "100%", marginBottom: 8 }}
            >
              {saving ? "Filing…" : "File inspection · Raise work orders"}
            </Button>
            <button
              onClick={() => save("draft")}
              disabled={saving || !unitId}
              style={{ width: "100%", background: "none", border: "none", color: "var(--clg-royal)", fontSize: 12.5, fontWeight: 600, cursor: "pointer" }}
            >
              Save as draft
            </button>
          </Card>
        </div>
      </div>
    </div>
  );
}
