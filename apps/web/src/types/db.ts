// Row types the client reads (subset of supabase/migrations).
// TODO(spec): replace with `supabase gen types typescript --local` once a local Supabase stack exists.
export const ACCENTS = ["lime", "cobalt", "violet", "emerald", "fuchsia", "powder"] as const;
export type Accent = (typeof ACCENTS)[number];

export const SCENES = ["today", "camera", "ration", "research", "scripts", "script", "locations", "shoot", "settings"] as const;
export type Scene = (typeof SCENES)[number];

export function isAccent(v: unknown): v is Accent {
  return typeof v === "string" && (ACCENTS as readonly string[]).includes(v);
}

export function isScene(v: unknown): v is Scene {
  return typeof v === "string" && (SCENES as readonly string[]).includes(v);
}

export interface Profile {
  id: string;
  display_name: string | null;
  first_name: string | null;
  assistant_name: string;
  accent: Accent;
  tone: "strict" | "friendly" | "sarcastic";
  timezone: string;
  voice_key: string;
  walkie_mode: boolean;
}

export interface MessageRow {
  id: number;
  role: "user" | "assistant";
  text: string;
  created_at: string;
}

// --- ration (SPEC §4.6): the same shapes as supabase/functions/_shared/ration-service.ts and ration.ts ----------

export type Sex = "female" | "male";
export type Activity = "low" | "light" | "medium" | "high";
export const ACTIVITIES: Activity[] = ["low", "light", "medium", "high"];

export interface FoodEntry {
  id: number;
  name: string;
  qty: number | null;
  unit: string | null;
  kcal: number;
}

export interface WeightPoint {
  day: string;
  kg: number;
}

/** What the `ration` scene shows. Every number in it comes from the server (SPEC §0.4). */
export interface RationView {
  day: string;
  coaching: boolean;
  complete: boolean;
  daily_kcal: number | null;
  eaten: number;
  remaining: number | null;
  entries: FoodEntry[];
  goal: { goal_weight_kg: number; goal_date: string | null; weight_kg: number | null } | null;
  weight: { last: number | null; last_day: string | null; series: WeightPoint[] };
}

export const ALLOWANCE_UNITS = ["piece", "slice", "spoon", "cup", "gram", "ml"] as const;
export type AllowanceUnit = (typeof ALLOWANCE_UNITS)[number];

/** «Сколько можно» (§10.2), computed by the server and sent with the `scene: ration` event. */
export interface Allowance {
  food: string;
  unit: AllowanceUnit;
  kcal_per_unit: number;
  daily_kcal: number;
  eaten: number;
  remaining: number;
  budget: number;
  units: number;
  verdict: "yes" | "no";
}

export interface NutritionProfile {
  sex: Sex | null;
  birth_year: number | null;
  height_cm: number | null;
  weight_kg: number | null;
  activity: Activity | null;
  goal_weight_kg: number | null;
  goal_date: string | null;
  coaching: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Narrows the `data` of a `scene: ration` event. */
export function readRationScene(data: unknown): { ration: RationView; allowance: Allowance | null } | null {
  if (!isObj(data) || !isObj(data.ration) || typeof data.ration.eaten !== "number" || !Array.isArray(data.ration.entries)) return null;
  const a = data.allowance;
  const allowance = isObj(a) && typeof a.units === "number" && (ALLOWANCE_UNITS as readonly string[]).includes(String(a.unit))
    ? (a as unknown as Allowance)
    : null;
  return { ration: data.ration as unknown as RationView, allowance };
}
