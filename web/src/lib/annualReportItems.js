// CLG Annual Vehicle Inspection Report -- the 16 sections and every line of the minimum
// periodic inspection standards in 49 CFR Part 396, Appendix A, in the order and wording of
// the standard annual vehicle inspection report. Each line is marked OK, Needs repair or N/A
// (does not apply to this vehicle); a Needs-repair line can carry the date it was repaired.
//
// Item keys are "<section><letter>" ("1a", "7j"); sections with a single line use the bare
// number ("5", "12"). Stored on annual_inspections.report_results as
//   { "1a": { status: "ok" | "needs_repair" | "na", repaired_date: "YYYY-MM-DD" | null }, ... }
// (report_version = 2). `category` is the work order category a Needs-repair line is raised
// under (must stay in the wo_category enum / categories.js).

export const ANNUAL_REPORT_VERSION = 2;

export const STATUS_OK = "ok";
export const STATUS_REPAIR = "needs_repair";
export const STATUS_NA = "na";

export const ANNUAL_REPORT_SECTIONS = [
  { n: 1, title: "Brake System", category: "Brakes", items: [
    { key: "1a", label: "Service Brakes" },
    { key: "1b", label: "Parking Brake System" },
    { key: "1c", label: "Brake Drums or Rotors" },
    { key: "1d", label: "Brake Hose" },
    { key: "1e", label: "Brake Tubing" },
    { key: "1f", label: "Low Pressure Warning Device" },
    { key: "1g", label: "Tractor Protection Valve" },
    { key: "1h", label: "Air Compressor" },
    { key: "1i", label: "Electric Brakes" },
    { key: "1j", label: "Hydraulic Brakes" },
    { key: "1k", label: "Vacuum Systems" },
    { key: "1l", label: "Antilock Brake System" },
    { key: "1m", label: "Automatic Brake Adjusters" },
  ] },
  { n: 2, title: "Coupling Devices", category: "Body / Structural", items: [
    { key: "2a", label: "Fifth Wheels" },
    { key: "2b", label: "Pintle Hooks" },
    { key: "2c", label: "Drawbar/Towbar Eye" },
    { key: "2d", label: "Drawbar/Towbar Tongue" },
    { key: "2e", label: "Safety Devices" },
    { key: "2f", label: "Saddle-Mounts" },
  ] },
  { n: 3, title: "Exhaust System", category: "Engine", items: [
    { key: "3a", label: "No leaks forward of/directly below the driver/sleeper compartment." },
    { key: "3b", label: "Bus: No leaking/discharging in violation of standard." },
    { key: "3c", label: "Unlikely to burn, char, or damage the electrical wiring, fuel supply, or any combustible part of vehicle." },
  ] },
  { n: 4, title: "Fuel System", category: "Engine", items: [
    { key: "4a", label: "No visible leak." },
    { key: "4b", label: "Fuel Tank Filler Cap" },
    { key: "4c", label: "Fuel tank securely attached." },
  ] },
  { n: 5, title: "Lighting Devices", category: "Electrical", items: [
    { key: "5", label: "All required lights/reflectors operable." },
  ] },
  { n: 6, title: "Safe Loading", category: "Body / Structural", items: [
    { key: "6a", label: "Vehicle parts, load, dunnage, spare tire, etc., secured." },
    { key: "6b", label: "Front End Structure" },
    { key: "6c", label: "Intermodal Container Securement Devices" },
  ] },
  { n: 7, title: "Steering Mechanism", category: "Suspension", items: [
    { key: "7a", label: "Steering Wheel Free Play" },
    { key: "7b", label: "Steering Column" },
    { key: "7c", label: "Front Axle Beam/All Other Steering Components" },
    { key: "7d", label: "Steering Gear Box" },
    { key: "7e", label: "Pitman Arm" },
    { key: "7f", label: "Power Steering" },
    { key: "7g", label: "Ball and Socket Joints" },
    { key: "7h", label: "Tie Rods and Drag Links" },
    { key: "7i", label: "Nuts" },
    { key: "7j", label: "Steering System" },
  ] },
  { n: 8, title: "Suspension", category: "Suspension", items: [
    { key: "8a", label: "Axle Positioning Parts" },
    { key: "8b", label: "Spring Assembly" },
    { key: "8c", label: "Torque, Radius or Tracking Components" },
  ] },
  { n: 9, title: "Frame", category: "Body / Structural", items: [
    { key: "9a", label: "Frame Members" },
    { key: "9b", label: "Tire and Wheel Clearance" },
    { key: "9c", label: "Adjustable Axle Assemblies (Sliding Subframes)" },
  ] },
  { n: 10, title: "Tires", category: "Tires", items: [
    { key: "10a", label: "Steer-Axle Tires" },
    { key: "10b", label: "All Other Tires" },
    { key: "10c", label: "Speed-Restricted Tires" },
  ] },
  { n: 11, title: "Wheels and Rims", category: "Tires", items: [
    { key: "11a", label: "Lock or Side Ring" },
    { key: "11b", label: "Wheels and Rims" },
    { key: "11c", label: "Fasteners" },
    { key: "11d", label: "Welds" },
  ] },
  { n: 12, title: "Windshield Glazing", category: "Body / Structural", items: [
    { key: "12", label: "No cracks, discoloration, obstacles, etc. (see 393.60 for exceptions)." },
  ] },
  { n: 13, title: "Windshield Wipers", category: "Electrical", items: [
    { key: "13", label: "No missing, damaged, or inoperable wipers." },
  ] },
  { n: 14, title: "Motorcoach Seats", category: "Body / Structural", items: [
    { key: "14", label: "Seats securely fastened to the vehicle structure." },
  ] },
  { n: 15, title: "Rear Impact Guard", category: "Body / Structural", items: [
    { key: "15", label: "In place, securely attached, proper size, proper placement (see 393.86)." },
  ] },
  // Section 16 is free text ("List any other condition(s) which may prevent safe operation of
  // this vehicle."): stored on annual_inspections.other_conditions, not as a marked line.
  { n: 16, title: "Other", category: "General Repair", freeText: true,
    prompt: "List any other condition(s) which may prevent safe operation of this vehicle.", items: [] },
];

export const ALL_REPORT_ITEMS = ANNUAL_REPORT_SECTIONS.flatMap((s) => s.items.map((i) => ({ ...i, section: s })));

// Exact wording of the report (kept in one place so the filing form and the printed report agree).
export const QUALIFICATION_STATEMENT = "This inspector meets the qualification requirements in Section 396.19.";
export const CERTIFICATION_STATEMENT = "This vehicle has passed all the inspection items for the annual vehicle inspection in accordance with 49 CFR Part 396.";
export const MARKING_INSTRUCTIONS = "Instructions: mark column entries to verify inspection: ✓ OK, X Needs repair, NA if items do not apply, Repaired date.";

export const VEHICLE_TYPES = [
  { value: "tractor", label: "Tractor" },
  { value: "trailer", label: "Trailer" },
  { value: "truck", label: "Truck" },
  { value: "bus", label: "Bus" },
  { value: "other", label: "(Other)" },
];

export const VEHICLE_ID_TYPES = [
  { value: "lic_plate", label: "Lic. plate no." },
  { value: "vin", label: "VIN" },
  { value: "other", label: "Other" },
];

export function reportItemsNeedingRepair(results) {
  return ALL_REPORT_ITEMS.filter((i) => results?.[i.key]?.status === STATUS_REPAIR);
}

// Needing repair and no repaired date entered yet.
export function reportItemsOutstanding(results) {
  return reportItemsNeedingRepair(results).filter((i) => !results?.[i.key]?.repaired_date);
}

export function reportUnmarkedItems(results) {
  return ALL_REPORT_ITEMS.filter((i) => !results?.[i.key]?.status);
}
