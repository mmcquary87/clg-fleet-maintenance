import { useState } from "react";
import { X, Loader2 } from "lucide-react";
import { Card, Field, Input, Select, Button, Alert } from "../../ds";
import { supabase } from "../../lib/supabaseClient";
import { CATEGORIES } from "../../lib/categories";

export default function VendorForm({ vendor, onCancel, onSaved }) {
  const [name, setName] = useState(vendor?.name ?? "");
  const [specialty, setSpecialty] = useState(vendor?.specialty_category ?? "");
  const [contactName, setContactName] = useState(vendor?.contact_name ?? "");
  const [contactEmail, setContactEmail] = useState(vendor?.contact_email ?? "");
  const [phone, setPhone] = useState(vendor?.phone ?? "");
  const [address, setAddress] = useState(vendor?.address ?? "");
  const [street, setStreet] = useState(vendor?.street ?? "");
  const [city, setCity] = useState(vendor?.city ?? "");
  const [stateCode, setStateCode] = useState(vendor?.state ?? "");
  const [zip, setZip] = useState(vendor?.zip ?? "");
  const [website, setWebsite] = useState(vendor?.website ?? "");
  const [mobile, setMobile] = useState(!!vendor?.is_mobile_service);
  const [allHours, setAllHours] = useState(!!vendor?.is_24_7);
  const [notes, setNotes] = useState(vendor?.notes ?? "");
  const [intacctVendorId, setIntacctVendorId] = useState(vendor?.intacct_vendor_id ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const onSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    const fields = {
      name: name.trim(),
      specialty_category: specialty || null,
      contact_name: contactName.trim() || null,
      contact_email: contactEmail.trim() || null,
      phone: phone.trim() || null,
      address: address.trim() || null,
      street: street.trim() || null,
      city: city.trim() || null,
      state: stateCode.trim().toUpperCase() || null,
      zip: zip.trim() || null,
      website: website.trim() || null,
      is_mobile_service: mobile,
      is_24_7: allHours,
      notes: notes.trim() || null,
      intacct_vendor_id: intacctVendorId.trim() || null,
    };
    // A shop a person adds by hand is approved and its fields count as typed by a person (a receipt never overwrites
    // them). On an edit the database marks changed fields itself.
    const now = new Date().toISOString();
    const manual = Object.fromEntries(["street", "city", "state", "zip", "phone", "contact_email", "website"]
      .filter((k) => fields[k]).map((k) => [k, { source: "manual", at: now }]));
    const { error: err } = vendor
      ? await supabase.from("vendors").update(fields).eq("id", vendor.id)
      : await supabase.from("vendors").insert({ ...fields, field_sources: manual, location_source: fields.street || fields.city ? "manual" : null });
    setSubmitting(false);
    if (err) {
      setError(err.message);
    } else {
      onSaved();
    }
  };

  return (
    <Card style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <h3 style={{ fontSize: "var(--clg-size-h5)", fontWeight: 700 }}>{vendor ? "Edit vendor" : "New vendor"}</h3>
        <button type="button" onClick={onCancel} style={{ background: "none", border: "none", cursor: "pointer", color: "var(--clg-text-muted)" }}>
          <X size={18} />
        </button>
      </div>

      {error && <Alert tone="critical" style={{ marginBottom: 14 }}>{error}</Alert>}

      <form onSubmit={onSubmit}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 16, marginBottom: 20 }}>
          <Field label="Vendor name" required>
            <Input required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rush Truck Center" />
          </Field>
          <Field label="Specialty" help="Optional — helps with vendor spend breakdowns">
            <Select
              value={specialty}
              onChange={(e) => setSpecialty(e.target.value)}
              placeholder="No specialty"
              options={CATEGORIES}
            />
          </Field>
          <Field label="Contact name" help="Optional — who to address the email to">
            <Input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="e.g. Dana at the front desk" />
          </Field>
          <Field label="Contact email" help="Optional — enables the notify-shop email">
            <Input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="shop@example.com" />
          </Field>
          <Field label="Phone">
            <Input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(555) 555-0100" />
          </Field>
          <Field label="Street">
            <Input value={street} onChange={(e) => setStreet(e.target.value)} placeholder="e.g. 2981 Strickland St" />
          </Field>
          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gap: 8 }}>
            <Field label="City"><Input value={city} onChange={(e) => setCity(e.target.value)} /></Field>
            <Field label="State"><Input value={stateCode} maxLength={2} onChange={(e) => setStateCode(e.target.value)} placeholder="FL" /></Field>
            <Field label="ZIP"><Input value={zip} maxLength={10} onChange={(e) => setZip(e.target.value)} /></Field>
          </div>
          {address && !street && !city && (
            <Field label="Old address note" help="Free text from before the shop database — move it into Street / City above">
              <Input value={address} onChange={(e) => setAddress(e.target.value)} />
            </Field>
          )}
          <Field label="Website">
            <Input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="example.com" />
          </Field>
          <div style={{ display: "flex", gap: 18, alignItems: "center", fontSize: 13 }}>
            <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
              <input type="checkbox" checked={mobile} onChange={(e) => setMobile(e.target.checked)} /> Mobile / road service
            </label>
            <label style={{ display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}>
              <input type="checkbox" checked={allHours} onChange={(e) => setAllHours(e.target.checked)} /> Open 24/7
            </label>
          </div>
          <Field label="Sage Intacct Vendor ID" help="Optional — enables including this vendor in the Intacct AP export">
            <Input value={intacctVendorId} onChange={(e) => setIntacctVendorId(e.target.value)} placeholder="e.g. RUSHTRUCK" />
          </Field>
          <Field label="Notes" help="Account #, terms, anything worth remembering" style={{ gridColumn: "1 / -1" }}>
            <textarea
              value={notes} onChange={(e) => setNotes(e.target.value)} rows={2}
              style={{
                width: "100%", boxSizing: "border-box", fontFamily: "var(--clg-font-body)", fontSize: "var(--clg-size-body)",
                color: "var(--clg-text-body)", background: "var(--clg-surface-page)", border: "1px solid var(--clg-border-default)",
                borderRadius: "var(--clg-radius-sm)", padding: "11px 12px", resize: "vertical",
              }}
            />
          </Field>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <Button type="button" variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
          <Button type="submit" size="sm" disabled={submitting}>
            {submitting && <Loader2 size={14} className="spin" />}
            {vendor ? "Save changes" : "Save vendor"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
