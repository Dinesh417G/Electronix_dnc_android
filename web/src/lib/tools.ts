// The costing and drawing → program endpoints (crates/ex-quote, crates/ex-cam,
// ex-api's drawing reader). Types mirror the Rust structs field for field.

import { call } from "./api";

export type MaterialCode =
  | "mild_steel" | "en8" | "en19" | "en24" | "en31" | "ss304" | "ss316"
  | "al6061" | "al6082" | "brass" | "copper" | "cast_iron" | "delrin" | "other";

export const MATERIALS: { code: MaterialCode; label: string }[] = [
  { code: "mild_steel", label: "Mild steel" },
  { code: "en8", label: "EN8" },
  { code: "en19", label: "EN19" },
  { code: "en24", label: "EN24" },
  { code: "en31", label: "EN31" },
  { code: "ss304", label: "SS304" },
  { code: "ss316", label: "SS316" },
  { code: "al6061", label: "Aluminium 6061" },
  { code: "al6082", label: "Aluminium 6082" },
  { code: "brass", label: "Brass" },
  { code: "copper", label: "Copper" },
  { code: "cast_iron", label: "Cast iron" },
  { code: "delrin", label: "Delrin" },
  { code: "other", label: "Other (enter density)" },
];

export type Stock =
  | {
      shape: "round";
      diameter_mm: number;
      part_length_mm: number;
      facing_allowance_mm: number;
      part_off_width_mm: number;
      grip_per_part_mm: number;
    }
  | { shape: "block"; length_mm: number; width_mm: number; thickness_mm: number };

export interface OutsideProcess {
  name: string;
  cost_per_part: number;
  lead_days: number;
}

export interface QuoteInput {
  material: MaterialCode;
  density_g_cm3: number | null;
  material_price_per_kg: number;
  scrap_percent: number;
  stock: Stock;
  machine_hour_rate: number;
  cycle_time_min: number;
  setup_hours: number;
  tooling_per_part: number;
  outside_processes: OutsideProcess[];
  inspection_per_part: number;
  packing_freight_per_part: number;
  overhead_percent: number;
  rejection_percent: number;
  margin_percent: number;
  gst_percent: number;
  quantities: number[];
  material_lead_days: number;
  dispatch_days: number;
  hours_per_day: number;
}

export interface QuoteLine {
  quantity: number;
  material: number;
  machining: number;
  setup: number;
  tooling: number;
  outside_processes: number;
  inspection: number;
  packing_freight: number;
  direct_cost: number;
  overhead: number;
  rejection: number;
  cost: number;
  margin: number;
  unit_price: number;
  gst: number;
  unit_price_with_gst: number;
  total_price: number;
  total_with_gst: number;
  machine_hours: number;
  delivery_days: number;
}

export interface Quote {
  stock_weight_kg: number;
  lines: QuoteLine[];
}

export const estimateQuote = (input: QuoteInput) => call<Quote>("POST", "/api/quotes/estimate", input);

export interface ProfilePoint {
  /** Diameter, mm. */
  x: number;
  /** mm; 0 at the front face, negative toward the chuck. */
  z: number;
}

export type ControlFamily = "fanuc0i_two_block" | "fanuc_single_block";

export interface TurningJob {
  program_number: number;
  part_name: string;
  material: string;
  control: ControlFamily;
  stock_diameter: number;
  face_stock: number;
  profile: ProfilePoint[];
  rough_tool: string;
  finish_tool: string;
  depth_of_cut: number;
  retract: number;
  finish_allowance_x: number;
  finish_allowance_z: number;
  rough_feed: number;
  finish_feed: number;
  rough_css: number;
  finish_css: number;
  max_rpm: number;
  nose_radius_comp: boolean;
  coolant: boolean;
  machine_max_rpm: number | null;
  machine_max_z_travel: number | null;
  machine_max_diameter: number | null;
  not_generated: string[];
}

export interface TurningProgram {
  program: string;
  warnings: string[];
  cycle_time_min: number;
  part_length: number;
  stock_diameter: number;
  profile: ProfilePoint[];
}

export const generateTurning = (job: TurningJob) =>
  call<TurningProgram>("POST", "/api/cam/turning", job);

export interface DrawingReading {
  part_name: string | null;
  drawing_number: string | null;
  material: string | null;
  part_type: "turned" | "milled" | "unknown";
  overall_length_mm: number | null;
  max_diameter_mm: number | null;
  profile: { diameter_mm: number; z_mm: number }[];
  features: { kind: string; description: string }[];
  tolerances: { dimension: string; tolerance: string }[];
  notes: string[];
  confidence: "high" | "medium" | "low";
  warnings: string[];
}

export const readDrawing = (image: string) =>
  call<DrawingReading>("POST", "/api/drawings/read", { image });

/** What the drawing screen hands to the quote screen. */
export interface QuotePrefill {
  partName: string;
  cycleTimeMin: number;
  barDiameter: number;
  partLength: number;
  faceStock: number;
}
