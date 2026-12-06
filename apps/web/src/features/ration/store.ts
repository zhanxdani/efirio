// The ration on the client (SPEC §4.6, §7.2): what the `ration` scene and the memory chip show. The data comes either
// with a `scene: ration` event from voice-turn or from RLS reads (manual navigation); writes go through app-actions.
// The client never computes a norm, a remainder or an allowance: every number arrives from the server.
import { create } from "zustand";
import { appAction, photoAction } from "../../shared/lib/api";
import { supabase } from "../../shared/lib/supabase";
import type { Allowance, FoodEntry, FoodPhotoResult, NutritionProfile, RationView, WeightPoint } from "../../types/db";

export const WEIGHT_DAYS = 30;

export const EMPTY_PROFILE: NutritionProfile = {
  sex: null, birth_year: null, height_cm: null, weight_kg: null, activity: null, goal_weight_kg: null, goal_date: null, coaching: true,
};

interface RationState {
  view: RationView | null;
  profile: NutritionProfile | null;
  /** The last «сколько можно» answer; cleared when the scene is opened by hand. */
  allowance: Allowance | null;
  /** Bumps on every new allowance, so the recount animation replays. */
  allowanceSeq: number;
  status: "idle" | "loading" | "ready" | "error";
  /** Who the ration belongs to (set by useRationSync); needed for the RLS reads. */
  owner: { userId: string; timezone: string } | null;
  set: (view: RationView, allowance?: Allowance | null) => void;
  clearAllowance: () => void;
  reset: () => void;
}

export const useRation = create<RationState>((set) => ({
  view: null,
  profile: null,
  allowance: null,
  allowanceSeq: 0,
  status: "idle",
  owner: null,
  set: (view, allowance) =>
    set((s) => ({
      view,
      status: "ready",
      allowance: allowance === undefined ? s.allowance : allowance,
      allowanceSeq: allowance ? s.allowanceSeq + 1 : s.allowanceSeq,
    })),
  clearAllowance: () => set({ allowance: null }),
  reset: () => set({ view: null, profile: null, allowance: null, status: "idle", owner: null }),
}));

export function localDay(now: Date, timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

interface RationToday {
  daily_kcal: number | null;
  coaching: boolean;
  eaten: number;
  remaining: number | null;
  entries: FoodEntry[];
}

const PROFILE_COLUMNS = "sex, birth_year, height_cm, weight_kg, activity, goal_weight_kg, goal_date, coaching";

/** Reads today's ration under RLS: ration_today() (the server-side sums), the profile and 30 days of weight. */
export async function fetchRation(userId: string, timezone: string): Promise<{ view: RationView; profile: NutritionProfile | null }> {
  const day = localDay(new Date(), timezone);
  const db = supabase();
  const [today, prof, weights] = await Promise.all([
    db.rpc("ration_today"),
    db.from("nutrition_profiles").select(PROFILE_COLUMNS).eq("user_id", userId).maybeSingle(),
    db.from("weight_log").select("day, kg").eq("user_id", userId).gte("day", addDays(day, -(WEIGHT_DAYS - 1))).order("day"),
  ]);
  if (today.error) throw today.error;
  if (prof.error) throw prof.error;
  if (weights.error) throw weights.error;
  const t = today.data as RationToday;
  const p = prof.data as NutritionProfile | null;
  const series = ((weights.data ?? []) as WeightPoint[]).map((w) => ({ day: w.day, kg: Number(w.kg) }));
  const complete = !!p && p.sex !== null && p.birth_year !== null && p.height_cm !== null && p.weight_kg !== null && p.activity !== null;
  const last = series[series.length - 1] ?? null;
  const coaching = t.coaching;
  const view: RationView = {
    day,
    coaching,
    complete,
    daily_kcal: coaching && complete ? t.daily_kcal : null,
    eaten: t.eaten,
    remaining: coaching && complete ? t.remaining : null,
    entries: t.entries.map((e) => ({ id: e.id, name: e.name, qty: e.qty === null ? null : Number(e.qty), unit: e.unit, kcal: e.kcal })),
    goal: coaching && p && p.goal_weight_kg !== null
      ? { goal_weight_kg: Number(p.goal_weight_kg), goal_date: p.goal_date, weight_kg: p.weight_kg === null ? null : Number(p.weight_kg) }
      : null,
    weight: { last: last?.kg ?? (p?.weight_kg === null || !p ? null : Number(p.weight_kg)), last_day: last?.day ?? null, series },
  };
  return { view, profile: p };
}

/** When the day's meals were logged (pocket Efi: «пора поесть?»): created_at of the entries that are not deleted. */
export async function fetchMealTimes(userId: string, day: string): Promise<string[]> {
  const { data, error } = await supabase().from("food_log").select("created_at").eq("user_id", userId).eq("day", day)
    .is("deleted_at", null).order("created_at");
  if (error) throw error;
  return ((data ?? []) as { created_at: string }[]).map((r) => r.created_at);
}

/** Loads (or reloads) the ration; failures leave the last good view and set `error`. */
export async function refreshRation(userId: string, timezone: string): Promise<void> {
  const s = useRation.getState();
  if (!s.view) useRation.setState({ status: "loading" });
  try {
    const { view, profile } = await fetchRation(userId, timezone);
    useRation.setState({ view, profile, status: "ready" });
  } catch {
    useRation.setState({ status: useRation.getState().view ? "ready" : "error" });
  }
}

async function token(): Promise<string> {
  const { data } = await supabase().auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new Error("no session");
  return t;
}

export interface SavedNorm {
  daily_kcal: number;
  unrealistic: boolean;
  realistic_date: string | null;
  needs_date: boolean;
}

/** nutrition_save: the server recomputes the norm (§10.1). */
export async function saveNutrition(payload: Record<string, unknown>): Promise<{ norm: SavedNorm | null; minor: boolean }> {
  const r = await appAction<{ ration: RationView; norm: SavedNorm | null; minor: boolean }>("nutrition_save", payload, await token());
  useRation.getState().set(r.ration, null);
  useRation.setState((s) => ({
    profile: { ...(s.profile ?? EMPTY_PROFILE), ...(payload as Partial<NutritionProfile>), coaching: r.ration.coaching },
  }));
  return { norm: r.norm, minor: r.minor };
}

/** food_add, or a correction of an entry (replace_id). */
export async function saveFood(item: { name: string; kcal: number; replace_id?: number }): Promise<void> {
  const r = await appAction<{ ration: RationView }>("food_add", item, await token());
  useRation.getState().set(r.ration, null);
}

export async function saveWeight(kg: number): Promise<void> {
  const r = await appAction<{ ration: RationView }>("weight_add", { kg }, await token());
  useRation.getState().set(r.ration);
}

/** Deleting an own entry is a plain RLS update (only deleted_at is writable, SPEC §8.1); the sums come back from the server. */
export async function deleteFood(id: number): Promise<void> {
  const { error } = await supabase().from("food_log").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) throw error;
  useRation.getState().clearAllowance();
  const owner = useRation.getState().owner;
  if (owner) await refreshRation(owner.userId, owner.timezone);
}

/** «Еда по фото» (pocket Efi §8): the server logs the dishes it sees (the client computes no calories) and sends the
 *  new ration, which the store takes; errors come back as ApiError (not_food, rate_limited, …). */
export async function foodPhoto(frame: Blob): Promise<FoodPhotoResult> {
  const { data } = await supabase().auth.getSession();
  const r = await photoAction<FoodPhotoResult>("food_photo", frame, data.session?.access_token ?? null);
  if (!r.soft) useRation.getState().set(r.ration);
  else {
    // The gentle mode (§10.3): the answer comes without the norm and does not touch the ration — the scene's view
    // is read again as usual instead of taking the answer's.
    const owner = useRation.getState().owner;
    if (owner) void refreshRation(owner.userId, owner.timezone);
  }
  return r;
}
