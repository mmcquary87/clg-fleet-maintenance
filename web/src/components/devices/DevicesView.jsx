import { useMemo, useState } from "react";
import { Download, Loader2, Plus, RefreshCw } from "lucide-react";
import { Alert, Button, Card, EmptyState, FilterChip, Input, Page, PageHeader, StatusPill, Table } from "../../ds";
import { useDevices } from "../../hooks/useDevices";
import { downloadCsv } from "../../lib/exportCsv";
import { KIND_LABEL, KIND_PLURAL, STATUS_LABEL, STATUS_TONE, fmtDate, fmtDateTime } from "./deviceShared";
import DeviceDetailModal from "./DeviceDetailModal";
import DeviceAddModal from "./DeviceAddModal";

const STATUS_FILTERS = [
  ["all", "All"], ["installed", "Installed"], ["in_stock", "In stock"], ["defective", "Defective"], ["returned", "Returned"], ["gone", "Lost / retired"],
  ["noreport", "Not reporting"], ["inactive", "On inactive unit"],
];
// Samsara reports it, but it isn't "Connected" or hasn't connected in 48 hours (installed devices only).
const notReporting = (d) => d.status === "installed" && !!d.samsara_synced_at
  && (!/connected$/i.test(d.samsara_health ?? "") || (d.samsara_last_seen && Date.now() - new Date(d.samsara_last_seen).getTime() > 48 * 3600e3));
// Still installed on a unit that is no longer active: hardware that could be pulled and reused.
const onInactiveUnit = (d) => d.status === "installed" && d.unit_is_active === false;
const matchesStatus = (d, f) => f === "all" ? true
  : f === "gone" ? ["lost", "retired"].includes(d.status)
  : f === "noreport" ? notReporting(d)
  : f === "inactive" ? onInactiveUnit(d)
  : d.status === f;
const LIMIT = 250;

// Fleet > Devices: inventory of ELDs, trailer asset gateways and trailer interior sensors -- serial, status, where
// each is, which unit it is on, and every unit it has been on.
export default function DevicesView({ canManage }) {
  const api = useDevices();
  const { devices, units, loading, error } = api;
  const [kind, setKind] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState(null);
  const [showAll, setShowAll] = useState(false);

  const ofKind = useMemo(() => (kind === "all" ? devices : devices.filter((d) => d.kind === kind)), [devices, kind]);
  const q = query.trim().toLowerCase();
  const shown = useMemo(() => ofKind.filter((d) => matchesStatus(d, statusFilter) && (!q
    || `${d.serial_number} ${d.unit_number ?? ""} ${d.location ?? ""} ${d.model ?? ""} ${d.notes ?? ""}`.toLowerCase().includes(q))), [ofKind, statusFilter, q]);
  const visible = showAll ? shown : shown.slice(0, LIMIT);
  const count = (f) => ofKind.filter((d) => matchesStatus(d, f)).length;
  const mismatches = ofKind.filter((d) => d.samsara_unit_id && d.samsara_unit_id !== d.assigned_unit_id).length;
  const open = devices.find((d) => d.id === openId) ?? null;

  // Download what is on screen -- on "On inactive unit" this is the shop's pull list (sorted by unit).
  const exportList = () => {
    const list = shown.slice().sort((a, b) => String(a.unit_number ?? "").localeCompare(String(b.unit_number ?? ""), undefined, { numeric: true }) || a.serial_number.localeCompare(b.serial_number));
    const day = new Date().toISOString().slice(0, 10);
    downloadCsv(`${statusFilter === "inactive" ? "devices-to-pull" : "devices"}-${day}.csv`, list, [
      { label: "Unit", value: (d) => d.unit_number ?? "" },
      { label: "Type", value: (d) => KIND_LABEL[d.kind] },
      { label: "Serial", value: (d) => d.serial_number },
      { label: "Model", value: (d) => d.model ?? "" },
      { label: "Status", value: (d) => STATUS_LABEL[d.status] },
      { label: "Location", value: (d) => d.location ?? "" },
      { label: "Samsara health", value: (d) => d.samsara_health ?? "" },
      { label: "Last seen", value: (d) => (d.samsara_last_seen ? new Date(d.samsara_last_seen).toISOString().slice(0, 10) : "") },
      { label: "Pulled? (initials / date)", value: () => "" },
    ]);
  };

  const sync = async () => {
    setSyncing(true); setSyncMsg(null);
    const res = await api.syncSamsara();
    setSyncing(false);
    const d = res.data;
    setSyncMsg(res.error ? { tone: "critical", text: res.error }
      : { tone: "info", text: `Samsara has ${d.gateways} gateways: ${d.insertedInstalled + d.insertedSpare} new added, ${d.refreshedExisting} refreshed${d.mismatches ? `, ${d.mismatches} where Samsara disagrees with CLG OS` : ""}.` });
  };

  const columns = [
    { key: "serial", label: "Serial", primary: true },
    { key: "type", label: "Type" },
    { key: "status", label: "Status" },
    { key: "unit", label: "On unit" },
    { key: "where", label: "Location" },
    { key: "samsara", label: "Samsara" },
  ];
  const rows = visible.map((d) => {
    const bad = d.samsara_unit_id && d.samsara_unit_id !== d.assigned_unit_id;
    return {
      serial: <button type="button" onClick={() => setOpenId(d.id)} style={{ background: "none", border: "none", padding: 0, cursor: "pointer", fontWeight: 700, color: "var(--clg-royal)", textAlign: "left", fontFamily: "var(--clg-font-body)", fontSize: 13 }}>{d.serial_number}</button>,
      type: <span>{KIND_LABEL[d.kind]}{d.model ? <span style={{ display: "block", fontSize: 11, color: "var(--clg-text-muted)" }}>{d.model}</span> : null}</span>,
      status: <StatusPill tone={STATUS_TONE[d.status]}>{STATUS_LABEL[d.status]}</StatusPill>,
      unit: d.unit_number ? <span><strong>{d.unit_number}</strong>{d.installed_at ? <span style={{ display: "block", fontSize: 11, color: "var(--clg-text-muted)" }}>since {fmtDate(d.installed_at)}</span> : null}</span> : "—",
      where: d.status === "installed" ? "" : d.location || "—",
      samsara: (
        <span style={{ fontSize: 12 }}>
          {d.samsara_health ?? "—"}
          {d.samsara_last_seen ? <span style={{ display: "block", fontSize: 11, color: "var(--clg-text-muted)" }}>seen {fmtDateTime(d.samsara_last_seen)}</span> : null}
          {bad ? <StatusPill tone="red">Samsara says unit {d.samsara_unit_number}</StatusPill> : null}
        </span>
      ),
    };
  });

  return (
    <Page maxWidth={1200}>
      <PageHeader
        eyebrow="Fleet"
        title="Device inventory"
        lede="ELDs, trailer asset gateways and trailer interior sensors: where each one is, which unit it is on, and every unit it has been on."
        actions={canManage ? (
          <>
            <Button size="sm" variant="outline" iconLeft={syncing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} disabled={syncing} onClick={sync}>{syncing ? "Syncing…" : "Sync from Samsara"}</Button>
            <Button size="sm" iconLeft={<Plus size={14} />} onClick={() => setAdding(true)}>Add devices</Button>
          </>
        ) : null}
      />

      {error && <Alert tone="critical" title="Couldn’t load the inventory" style={{ marginBottom: 14 }}>{error}</Alert>}
      {syncMsg && <Alert tone={syncMsg.tone} style={{ marginBottom: 14 }} onDismiss={() => setSyncMsg(null)}>{syncMsg.text}</Alert>}

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
        <FilterChip active={kind === "all"} onClick={() => setKind("all")}>All ({devices.length})</FilterChip>
        {Object.keys(KIND_LABEL).map((k) => (
          <FilterChip key={k} active={kind === k} onClick={() => setKind(k)}>{KIND_PLURAL[k]} ({devices.filter((d) => d.kind === k).length})</FilterChip>
        ))}
      </div>

      {loading ? (
        <EmptyState><Loader2 size={16} className="spin" /> Loading the inventory…</EmptyState>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 14 }}>
            {[
              ["Installed", count("installed"), "#1F7A4D"],
              ["In stock", count("in_stock"), "var(--clg-navy)"],
              ["Defective / returned", count("defective") + count("returned"), count("defective") + count("returned") ? "var(--clg-ruby)" : "var(--clg-navy)"],
              ["Not reporting", count("noreport"), count("noreport") ? "var(--clg-ruby)" : "var(--clg-navy)"],
              ["On inactive units", count("inactive"), count("inactive") ? "#9A6B1E" : "var(--clg-navy)"],
              ["Samsara disagrees", mismatches, mismatches ? "var(--clg-ruby)" : "var(--clg-navy)"],
            ].map(([name, value, color]) => (
              <Card key={name} padding={16}>
                <div style={{ fontFamily: "var(--clg-font-heading)", fontWeight: 700, fontSize: 30, lineHeight: 1, color }}>{value}</div>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--clg-text-muted)", marginTop: 6 }}>{name}</div>
              </Card>
            ))}
          </div>

          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", margin: "18px 0 10px" }}>
            <div style={{ flex: "1 1 240px", maxWidth: 360 }}>
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search serial, unit, location…" aria-label="Search devices" />
            </div>
            {STATUS_FILTERS.map(([f, text]) => <FilterChip key={f} active={statusFilter === f} onClick={() => setStatusFilter(f)}>{text} ({count(f)})</FilterChip>)}
            <Button size="sm" variant="outline" iconLeft={<Download size={14} />} disabled={shown.length === 0} onClick={exportList}>Download list</Button>
          </div>
          {statusFilter === "inactive" && (
            <Alert tone="info" style={{ marginBottom: 12 }}>
              These devices are still installed on units that are no longer active. Download the list for the shop; as each one is pulled, open it and choose <strong>Remove from unit</strong> (in stock, with where it is now) so it can be reused.
            </Alert>
          )}

          {shown.length === 0 ? (
            <Card padding={24}><EmptyState>{devices.length === 0 ? "No devices yet. Use “Sync from Samsara” or “Add devices”." : "No devices match."}</EmptyState></Card>
          ) : (
            <Card padding={0}>
              <Table mobile="cards" columns={columns} rows={rows} />
              <div style={{ padding: "10px 14px", fontSize: 12, color: "var(--clg-text-muted)", display: "flex", gap: 10, alignItems: "center" }}>
                Showing {visible.length} of {shown.length}
                {!showAll && shown.length > LIMIT && <Button size="sm" variant="quiet" onClick={() => setShowAll(true)}>Show all</Button>}
              </div>
            </Card>
          )}

          <div style={{ marginTop: 18, fontSize: 11.5, color: "var(--clg-text-muted)", maxWidth: 840, lineHeight: 1.6 }}>
            ELDs go on tractors; asset gateways and trailer sensors go on trailers. A tractor or trailer holds one ELD or asset gateway at a time (a trailer can have several sensors).
            Devices Samsara already knows about (ELDs, trailer asset gateways and the interior sensors attached to them) were imported as installed; their real install dates aren’t known. Samsara is re-checked every 6 hours for new devices and for health, but it never changes what is recorded here.
            “Not reporting” = Samsara doesn’t show the device as connected or hasn’t heard from it in 48 hours. “On inactive unit” = still installed on a unit that is no longer active, so it can be pulled and reused. Dash cams are not tracked here.
          </div>
        </>
      )}

      {open && <DeviceDetailModal device={open} units={units} canManage={canManage} actions={api} loadHistory={api.loadHistory} onClose={() => setOpenId(null)} />}
      {adding && <DeviceAddModal initialKind={kind} actions={api} onClose={() => setAdding(false)} />}
    </Page>
  );
}
