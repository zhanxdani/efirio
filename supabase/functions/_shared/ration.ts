// Ration rules (SPEC §10.1, §10.2): the daily norm and «сколько можно». Pure functions, no imports with side
// effects: the dev mock API (scripts/dev-mock-api.mjs) loads this very file with Node type stripping, so the
// numbers on the mock stand are the server's numbers. Keep the syntax erasable (no enums, no parameter properties).
import type { Tone } from "./types.ts";

export type Sex = "female" | "male";
export type Activity = "low" | "light" | "medium" | "high";

export const ACTIVITY_FACTOR: Record<Activity, number> = { low: 1.2, light: 1.375, medium: 1.55, high: 1.725 };
/** The norm is never below this (§10.1). */
export const FLOOR_KCAL: Record<Sex, number> = { female: 1200, male: 1500 };
export const KCAL_PER_KG = 7700;
export const MAX_DEFICIT_SHARE = 0.2;
export const MAX_DEFICIT_KCAL = 700;
export const MAX_SURPLUS_KCAL = 300;
/** Snack budget as a share of the norm, by character (§10.2). */
export const SNACK_SHARE: Record<Tone, number> = { strict: 0.05, sarcastic: 0.08, friendly: 0.1 };
export const UNIT_KCAL_MIN = 1;
export const UNIT_KCAL_MAX = 2000;
export const ADULT_AGE = 18;

export interface NutritionFields {
  sex: Sex | null;
  birth_year: number | null;
  height_cm: number | null;
  weight_kg: number | null;
  activity: Activity | null;
  goal_weight_kg: number | null;
  /** YYYY-MM-DD */
  goal_date: string | null;
}

export const REQUIRED_FIELDS = ["sex", "birth_year", "height_cm", "weight_kg", "activity"] as const;

export type NormResult =
  | { ok: false; reason: "incomplete"; missing: string[] }
  | { ok: false; reason: "minor" }
  | {
    ok: true;
    daily_kcal: number;
    bmr: number;
    tdee: number;
    target: "lose" | "gain" | "keep";
    /** kcal per day below (lose) or above (gain) the expenditure that the norm actually gives. */
    change_per_day: number;
    /** What the goal and the date would need per day; null when there is no goal date. */
    wanted_per_day: number | null;
    floor: number;
    at_floor: boolean;
    /** The goal needs more than the rules allow (§10.1): the norm stays on the border. */
    unrealistic: boolean;
    /** When the goal is reachable within the rules; null when it is not reachable by the norm at all. */
    realistic_date: string | null;
    /** A goal weight without a date: no deficit until the date is named. */
    needs_date: boolean;
  };

const DAY_MS = 86_400_000;

/** The current date in the blogger's timezone, YYYY-MM-DD (same as SQL user_day()). */
export function localDay(now: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** Age by calendar year. TODO(spec): only the birth year is stored (F-8), so the age may be one year too high. */
export function ageOn(birthYear: number, today: string): number {
  return Number(today.slice(0, 4)) - birthYear;
}

export function missingFields(p: NutritionFields): string[] {
  return REQUIRED_FIELDS.filter((k) => p[k] === null || p[k] === undefined);
}

export function isMinor(p: Pick<NutritionFields, "birth_year">, today: string): boolean {
  return p.birth_year !== null && ageOn(p.birth_year, today) < ADULT_AGE;
}

/** Mifflin–St Jeor basal metabolic rate. */
export function bmr(sex: Sex, weightKg: number, heightCm: number, age: number): number {
  return 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === "male" ? 5 : -161);
}

export function computeNorm(p: NutritionFields, today: string): NormResult {
  const missing = missingFields(p);
  if (missing.length) return { ok: false, reason: "incomplete", missing };
  if (isMinor(p, today)) return { ok: false, reason: "minor" };
  const sex = p.sex!, weight = p.weight_kg!, activity = p.activity!;
  const base = bmr(sex, weight, p.height_cm!, ageOn(p.birth_year!, today));
  const tdee = base * ACTIVITY_FACTOR[activity];
  const floor = FLOOR_KCAL[sex];
  const goal = p.goal_weight_kg;
  const days = p.goal_date ? daysBetween(today, p.goal_date) : null;
  const common = { bmr: Math.round(base), tdee: Math.round(tdee), floor };

  // No goal, or the goal is the current weight: keep.
  if (goal === null || Math.abs(goal - weight) < 0.05) {
    const norm = Math.max(Math.round(tdee), floor);
    return {
      ok: true, ...common, daily_kcal: norm, target: "keep", change_per_day: 0, wanted_per_day: null,
      at_floor: norm === floor && tdee < floor, unrealistic: false, realistic_date: null, needs_date: false,
    };
  }

  const kg = Math.abs(goal - weight);
  // A goal date in the past or today cannot be met at any pace.
  const wanted = days === null ? null : days <= 0 ? Infinity : (kg * KCAL_PER_KG) / days;

  if (goal < weight) {
    const maxDeficit = Math.min(MAX_DEFICIT_SHARE * tdee, MAX_DEFICIT_KCAL);
    const deficit = wanted === null ? 0 : Math.min(wanted, maxDeficit);
    let norm = Math.round(tdee - deficit);
    const atFloor = norm < floor;
    if (atFloor) norm = floor;
    const actual = tdee - norm;
    const unrealistic = wanted !== null && wanted > actual + 1;
    const realistic = unrealistic && actual > 1 ? addDays(today, Math.ceil((kg * KCAL_PER_KG) / actual)) : null;
    return {
      ok: true, ...common, daily_kcal: norm, target: "lose", change_per_day: Math.round(Math.max(actual, 0)),
      wanted_per_day: wanted === null || !isFinite(wanted) ? null : Math.round(wanted),
      at_floor: atFloor, unrealistic, realistic_date: realistic, needs_date: wanted === null,
    };
  }

  const surplus = wanted === null ? 0 : Math.min(wanted, MAX_SURPLUS_KCAL);
  const norm = Math.max(Math.round(tdee + surplus), floor);
  const unrealistic = wanted !== null && wanted > MAX_SURPLUS_KCAL;
  return {
    ok: true, ...common, daily_kcal: norm, target: "gain", change_per_day: Math.round(surplus),
    wanted_per_day: wanted === null || !isFinite(wanted) ? null : Math.round(wanted),
    at_floor: false, unrealistic,
    realistic_date: unrealistic ? addDays(today, Math.ceil((kg * KCAL_PER_KG) / MAX_SURPLUS_KCAL)) : null,
    needs_date: wanted === null,
  };
}

// ------------------------------------------------------------------------------------------------
// §10.2 «Сколько можно»

export const ALLOWANCE_UNITS = ["piece", "slice", "spoon", "cup", "gram", "ml"] as const;
export type AllowanceUnit = typeof ALLOWANCE_UNITS[number];
/** Weight and volume units are counted per 100 g / 100 ml: kcal per gram would fall under the 1 kcal floor. */
export const PER_100_UNITS: readonly AllowanceUnit[] = ["gram", "ml"];

export interface Allowance {
  food: string;
  unit: AllowanceUnit;
  /** kcal per unit (per 100 g / 100 ml for gram and ml), clamped to 1–2000. */
  kcal_per_unit: number;
  daily_kcal: number;
  eaten: number;
  remaining: number;
  /** min(remaining, share of the norm), never below 0. */
  budget: number;
  /** How many units fit (grams or ml for gram/ml). 0 means «нельзя». */
  units: number;
  verdict: "yes" | "no";
}

export function clampUnitKcal(v: number): number {
  if (!isFinite(v)) return UNIT_KCAL_MAX;
  return Math.min(UNIT_KCAL_MAX, Math.max(UNIT_KCAL_MIN, v));
}

export function allowance(
  a: { food: string; unit: AllowanceUnit; kcal_per_unit: number; daily_kcal: number; eaten: number; tone: Tone },
): Allowance {
  const kcal = clampUnitKcal(a.kcal_per_unit);
  const remaining = a.daily_kcal - a.eaten;
  const budget = Math.max(0, Math.min(remaining, SNACK_SHARE[a.tone] * a.daily_kcal));
  let units: number;
  if (PER_100_UNITS.includes(a.unit)) {
    const amount = Math.floor((budget * 100) / kcal);
    units = amount >= 20 ? amount - (amount % 5) : amount; // «можно 45 г», not «можно 47 г»
  } else {
    units = Math.floor(budget / kcal);
  }
  units = Math.max(0, units);
  return {
    food: a.food, unit: a.unit, kcal_per_unit: Math.round(kcal * 10) / 10, daily_kcal: a.daily_kcal, eaten: a.eaten,
    remaining, budget: Math.round(budget), units, verdict: remaining > 0 && units > 0 ? "yes" : "no",
  };
}
