export const KIND_LABEL = { eld: "ELD", asset_gateway: "Asset gateway", trailer_sensor: "Trailer sensor" };
export const KIND_PLURAL = { eld: "ELDs", asset_gateway: "Asset gateways", trailer_sensor: "Trailer sensors" };
export const KIND_UNIT_TYPE = { eld: "Truck", asset_gateway: "Trailer", trailer_sensor: "Trailer" };
export const KIND_MODEL_HINT = { eld: "e.g. VG55NA", asset_gateway: "e.g. AG53", trailer_sensor: "e.g. EM21 / door / temp" };
export const STATUS_LABEL = { installed: "Installed", in_stock: "In stock", defective: "Defective", returned: "Returned", lost: "Lost", retired: "Retired" };
export const STATUS_TONE = { installed: "green", in_stock: "neutral", defective: "red", returned: "yellow", lost: "red", retired: "pending" };
// Statuses a device can be in when it isn't on a unit.
export const OFF_UNIT_STATUSES = ["in_stock", "defective", "returned", "lost", "retired"];

export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "—");
