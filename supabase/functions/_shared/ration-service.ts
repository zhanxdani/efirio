// Ration on the server (SPEC §4.6, §10): reads and writes through the Store, computes the norm and «сколько можно».
// Shared by the model tools (voice-turn) and the manual actions (app-actions): the client never computes calories.
import {
  addDays,
  allowance,
  ALLOWANCE_UNITS,
  computeNorm,
  isMinor,
  localDay,
  missingFields,
} from "./ration.ts";
import type { Allowance, AllowanceUnit, NormResult, NutritionFields } from "./ration.ts";
import type { Store } from "./store.ts";
import type { FoodRow, FoodSource, NutritionRow, Tone, WeightRow } from "./types.ts";

export interface RationCtx {
  store: Store;
  userId: string;
  timezone: string;
  tone: Tone;
  now: Date;
}

/** What the `ration` scene shows (§11.4). The client builds the same shape from its RLS reads. */
export interface RationView {
  day: string;
  coaching: boolean;
  /** sex, birth year, height, weight and activity are filled. */
  complete: boolean;
  /** null when coaching is off or the profile is incomplete. */
  daily_kcal: number | null;
  eaten: number;
  remaining: number | null;
  entries: Pick<FoodRow, "id" | "name" | "qty" | "unit" | "kcal">[];
  /** Hidden in neutral mode. */
  goal: { goal_weight_kg: number; goal_date: string | null; weight_kg: number | null } | null;
  weight: { last: number | null; last_day: string | null; series: WeightRow[] };
}

export const WEIGHT_DAYS = 30;
export const MAX_FOOD_ITEMS = 10;
export const FOOD_NAME_MAX = 80;
export const UNIT_MAX = 20;

export const EMPTY_NUTRITION: NutritionRow = {
  sex: null, birth_year: null, height_cm: null, weight_kg: null, activity: null,
  goal_weight_kg: null, goal_date: null, daily_kcal: null, coaching: true,
};

export const today = (ctx: Pick<RationCtx, "now" | "timezone">) => localDay(ctx.now, ctx.timezone);

export function buildView(day: string, row: NutritionRow | null, food: FoodRow[], weights: WeightRow[]): RationView {
  const n = row ?? EMPTY_NUTRITION;
  const eaten = food.reduce((s, f) => s + f.kcal, 0);
  const complete = missingFields(n).length === 0;
  const daily = n.coaching && complete ? n.daily_kcal : null;
  const last = weights[weights.length - 1] ?? null;
  return {
    day,
    coaching: n.coaching,
    complete,
    daily_kcal: daily,
    eaten,
    remaining: daily === null ? null : daily - eaten,
    entries: food.map(({ id, name, qty, unit, kcal }) => ({ id, name, qty, unit, kcal })),
    goal: n.coaching && n.goal_weight_kg !== null
      ? { goal_weight_kg: n.goal_weight_kg, goal_date: n.goal_date, weight_kg: n.weight_kg }
      : null,
    weight: { last: last?.kg ?? n.weight_kg, last_day: last?.day ?? null, series: weights },
  };
}

export async function loadView(ctx: RationCtx): Promise<RationView> {
  const day = today(ctx);
  const [row, food, weights] = await Promise.all([
    ctx.store.getNutrition(ctx.userId),
    ctx.store.foodForDay(ctx.userId, day),
    ctx.store.weightSince(ctx.userId, addDays(day, -(WEIGHT_DAYS - 1))),
  ]);
  return buildView(day, row, food, weights);
}

// --- validation (eager tool input may be truncated or invalid: SPEC §12.2) ------------------------

export type NutritionPatch = Partial<NutritionFields>;
type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && isFinite(v) ? v : null);
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const NUTRITION_KEYS = ["sex", "birth_year", "height_cm", "weight_kg", "activity", "goal_weight_kg", "goal_date"] as const;

export function validateNutritionPatch(input: unknown, day: string, extraKeys: string[] = []): Result<NutritionPatch> {
  if (!isObj(input)) return { ok: false, error: "input must be an object" };
  const out: NutritionPatch = {};
  const year = Number(day.slice(0, 4));
  for (const [k, v] of Object.entries(input)) {
    if (extraKeys.includes(k)) continue;
    switch (k) {
      case "sex":
        if (v !== "female" && v !== "male") return { ok: false, error: "sex must be female or male" };
        out.sex = v;
        break;
      case "birth_year": {
        const n = num(v);
        // ages 10–100 are accepted, so an age under 18 is stored and switches coaching off (§10.3)
        if (n === null || !Number.isInteger(n) || n < year - 100 || n > year - 10) return { ok: false, error: `birth_year must be ${year - 100}..${year - 10}` };
        out.birth_year = n;
        break;
      }
      case "height_cm": {
        const n = num(v);
        if (n === null || n < 100 || n > 250) return { ok: false, error: "height_cm must be 100..250" };
        out.height_cm = Math.round(n);
        break;
      }
      case "weight_kg":
      case "goal_weight_kg": {
        if (k === "goal_weight_kg" && v === null) {
          out.goal_weight_kg = null;
          break;
        }
        const n = num(v);
        if (n === null || n < 30 || n > 300) return { ok: false, error: `${k} must be 30..300` };
        out[k] = Math.round(n * 10) / 10;
        break;
      }
      case "activity":
        if (v !== "low" && v !== "light" && v !== "medium" && v !== "high") return { ok: false, error: "activity must be low, light, medium or high" };
        out.activity = v;
        break;
      case "goal_date":
        if (v === null) {
          out.goal_date = null;
          break;
        }
        if (typeof v !== "string" || !ISO_DAY.test(v) || isNaN(Date.parse(`${v}T00:00:00Z`))) return { ok: false, error: "goal_date must be YYYY-MM-DD" };
        if (v <= day || v > addDays(day, 3 * 366)) return { ok: false, error: "goal_date must be after today and within 3 years" };
        out.goal_date = v;
        break;
      default:
        return { ok: false, error: `unknown field ${k}; allowed: ${NUTRITION_KEYS.join(", ")}` };
    }
  }
  if (Object.keys(out).length === 0) return { ok: false, error: "at least one field is required" };
  return { ok: true, value: out };
}

/** The view for an answer that must carry no advice (food by photo in the gentle mode, F-28): what was eaten and the
 *  entries stay; the norm, what is left and the goal go. The stored ration is not touched. */
export function withoutAdvice(view: RationView): RationView {
  return { ...view, daily_kcal: null, remaining: null, goal: null };
}

export interface FoodItem {
  name: string;
  kcal: number;
  qty: number | null;
  unit: string | null;
}

export function validateFoodItem(v: unknown): Result<FoodItem> {
  if (!isObj(v)) return { ok: false, error: "item must be an object" };
  for (const k of Object.keys(v)) if (!["name", "kcal", "qty", "unit"].includes(k)) return { ok: false, error: `unknown field ${k}` };
  const name = typeof v.name === "string" ? v.name.replace(/\s+/g, " ").trim() : "";
  if ([...name].length < 1 || [...name].length > FOOD_NAME_MAX) return { ok: false, error: `name must be 1..${FOOD_NAME_MAX} characters` };
  const kcal = num(v.kcal);
  if (kcal === null || kcal < 0 || kcal > 5000) return { ok: false, error: "kcal must be 0..5000" };
  let qty: number | null = null;
  if (v.qty !== undefined && v.qty !== null) {
    qty = num(v.qty);
    if (qty === null || qty <= 0 || qty > 10_000) return { ok: false, error: "qty must be a positive number" };
  }
  let unit: string | null = null;
  if (v.unit !== undefined && v.unit !== null) {
    if (typeof v.unit !== "string" || [...v.unit.trim()].length > UNIT_MAX) return { ok: false, error: `unit must be up to ${UNIT_MAX} characters` };
    unit = v.unit.trim() || null;
  }
  return { ok: true, value: { name, kcal: Math.round(kcal), qty, unit } };
}

export function validateWeight(v: unknown): Result<number> {
  const n = num(v);
  if (n === null || n < 30 || n > 300) return { ok: false, error: "kg must be 30..300" };
  return { ok: true, value: Math.round(n * 10) / 10 };
}

export function isAllowanceUnit(v: unknown): v is AllowanceUnit {
  return typeof v === "string" && (ALLOWANCE_UNITS as readonly string[]).includes(v);
}

// --- writes ---------------------------------------------------------------------------------------

export interface NutritionSaved {
  row: NutritionRow;
  norm: NormResult;
  /** Coaching was switched off because the birth year means an age under 18 (§10.3). */
  minor: boolean;
}

/** Merges the patch, recomputes the norm (§10.1) and saves. `coaching` comes only from the settings (§10.3). */
export async function saveNutrition(ctx: RationCtx, patch: NutritionPatch, coaching?: boolean): Promise<NutritionSaved> {
  const day = today(ctx);
  const cur = (await ctx.store.getNutrition(ctx.userId)) ?? EMPTY_NUTRITION;
  const next: NutritionRow = { ...cur, ...patch };
  if (coaching !== undefined) next.coaching = coaching;
  const minor = isMinor(next, day);
  if (minor) next.coaching = false;
  const norm = computeNorm(next, day);
  next.daily_kcal = norm.ok ? norm.daily_kcal : null;
  await ctx.store.saveNutrition(ctx.userId, next);
  if (patch.weight_kg !== undefined && patch.weight_kg !== null) await ctx.store.saveWeight(ctx.userId, day, patch.weight_kg);
  return { row: next, norm, minor };
}

/** Today's weight: weight_log plus the profile weight, and the norm follows the new weight. */
export async function logWeight(ctx: RationCtx, kg: number): Promise<NutritionSaved> {
  return await saveNutrition(ctx, { weight_kg: kg });
}

export async function addFood(ctx: RationCtx, items: FoodItem[], source: FoodSource): Promise<FoodRow[]> {
  const day = today(ctx);
  return await ctx.store.addFood(items.map((i) => ({ user_id: ctx.userId, day, source, ...i })));
}

export async function undoFood(ctx: RationCtx): Promise<FoodRow | null> {
  return await ctx.store.undoLastFood(ctx.userId, today(ctx));
}

/** §10.3: neutral logging from now on. Only the settings switch it back. */
export async function pauseCoaching(ctx: RationCtx): Promise<void> {
  const cur = (await ctx.store.getNutrition(ctx.userId)) ?? EMPTY_NUTRITION;
  if (!cur.coaching) return;
  await ctx.store.saveNutrition(ctx.userId, { ...cur, coaching: false });
}

export type AllowanceOutcome =
  | { kind: "ok"; allowance: Allowance }
  | { kind: "neutral" }
  | { kind: "incomplete"; missing: string[] };

export function allowanceFor(view: RationView, row: NutritionRow | null, a: { food: string; unit: AllowanceUnit; kcal_per_unit: number }, tone: Tone): AllowanceOutcome {
  if (!view.coaching) return { kind: "neutral" };
  if (view.daily_kcal === null) return { kind: "incomplete", missing: missingFields(row ?? EMPTY_NUTRITION) };
  return { kind: "ok", allowance: allowance({ ...a, daily_kcal: view.daily_kcal, eaten: view.eaten, tone }) };
}

// --- the line about the ration in the per-turn state block (§7.4) --------------------------------

export function rationLine(view: RationView): string {
  if (!view.coaching) {
    return `Рацион: нейтральный учёт (подсчёт-коучинг выключен по правилам безопасности). Не называй норму, остаток и «можно/нельзя», не обсуждай похудение. Съедено сегодня ${view.eaten} ккал.`;
  }
  if (!view.complete || view.daily_kcal === null) {
    return `Рацион: профиль не заполнен, нормы нет. Съедено сегодня ${view.eaten} ккал.`;
  }
  return `Рацион сегодня: норма ${view.daily_kcal} ккал, съедено ${view.eaten}, осталось ${view.remaining}.`;
}
