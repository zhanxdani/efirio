// «Дело на 10 минут» (pocket Efi, design §3): which task the phone offers. Pure functions; the order is the owner's —
// reel, stories, idea, place, food — and the first that fits is the current one. Times and days follow the profile's
// time zone, not the phone's.
import type { RationView, ScriptCard, TodayView } from "../../types/db";
import { localDay } from "../ration/store";

export type TaskKind = "reel" | "stories" | "idea" | "place" | "food";
export type Meal = "breakfast" | "lunch" | "dinner";

export interface PocketData {
  today: TodayView | null;
  ideasCount: number | null;
  /** A new idea was saved during the profile's local day. */
  ideaToday: boolean | null;
  locationsCount: number | null;
  ration: RationView | null;
  /** created_at of today's food entries that are not deleted. */
  mealTimes: string[] | null;
  timezone: string;
  now: Date;
}

export interface TaskCard {
  kind: TaskKind;
  scriptId?: number;
  meal?: Meal;
  /** i18n key of the heading. */
  title: string;
  /** i18n key of the line under it. */
  why: string;
  params: Record<string, string | number>;
}

/** Meal windows in local hours, the end not included (design §3). */
const WINDOWS: { meal: Meal; from: number; to: number }[] = [
  { meal: "breakfast", from: 7, to: 10 },
  { meal: "lunch", from: 12, to: 15 },
  { meal: "dinner", from: 18, to: 21 },
];

/** Minutes since local midnight in `timezone` (the phone's own zone when the name is unknown). */
function localMinutes(d: Date, timezone: string): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d);
  } catch {
    return d.getHours() * 60 + d.getMinutes();
  }
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return (n("hour") % 24) * 60 + n("minute");
}

export function mealWindow(now: Date, timezone: string): Meal | null {
  const m = localMinutes(now, timezone);
  return WINDOWS.find((w) => m >= w.from * 60 && m < w.to * 60)?.meal ?? null;
}

/** Was any of these ideas saved during today's local day (midnight with the app open counts the new day)? */
export function isIdeaToday(createdAt: string[], now: Date, timezone: string): boolean {
  const day = localDay(now, timezone);
  return createdAt.some((c) => localDay(new Date(c), timezone) === day);
}

/** Scripts of the day in the order the today scene shows them. */
function dayScripts(t: TodayView): ScriptCard[] {
  return [...t.topics.map((x) => x.script).filter((s): s is ScriptCard => s !== null), ...t.extra];
}

function foodTask(d: PocketData): TaskCard | null {
  const r = d.ration;
  // §10.3: never nudge towards counting food when coaching is off by a risk; a norm needs a complete profile.
  if (!r || !r.coaching || !r.complete || d.mealTimes === null) return null;
  const meal = mealWindow(d.now, d.timezone);
  if (!meal) return null;
  const w = WINDOWS.find((x) => x.meal === meal)!;
  const day = localDay(d.now, d.timezone);
  const logged = d.mealTimes.some((c) => {
    const at = new Date(c);
    const m = localMinutes(at, d.timezone);
    return localDay(at, d.timezone) === day && m >= w.from * 60 && m < w.to * 60;
  });
  return logged ? null : { kind: "food", meal, title: `pocket.food.title.${meal}`, why: `pocket.food.why.${meal}`, params: {} };
}

/** Every task that fits now, in the owner's order; null while something it needs is not loaded (or is another day's). */
export function buildTasks(d: PocketData): TaskCard[] | null {
  const t = d.today;
  if (!t || d.ideasCount === null || d.ideaToday === null || d.locationsCount === null) return null;
  if (t.day !== localDay(d.now, d.timezone)) return null;
  const out: TaskCard[] = [];

  const script = dayScripts(t).find((s) => s.status === "ready" || s.status === "sent");
  if (script) {
    out.push({
      kind: "reel", scriptId: script.id, title: "pocket.reel.title", why: "pocket.reel.why",
      params: { title: script.title, seconds: script.duration_sec },
    });
  }

  const left = t.stories.filter((s) => s.status !== "shot").length;
  if (left > 0) {
    const topic = t.topics[0]?.title;
    out.push({
      kind: "stories",
      title: left === t.stories.length ? "pocket.stories.titleAll" : "pocket.stories.title",
      why: topic ? "pocket.stories.why" : "pocket.stories.whyPlain",
      // about three minutes per story (design §3: «~2–3 мин на сторис»)
      params: topic ? { left, minutes: left * 3, topic } : { left, minutes: left * 3 },
    });
  }

  if (!d.ideaToday) {
    out.push({
      kind: "idea", title: "pocket.idea.title", why: d.ideasCount === 0 ? "pocket.idea.whyEmpty" : "pocket.idea.why",
      params: { count: d.ideasCount },
    });
  }

  if (d.locationsCount === 0) out.push({ kind: "place", title: "pocket.place.title", why: "pocket.place.why", params: {} });

  const food = foodTask(d);
  if (food) out.push(food);
  return out;
}

/** The first task that was not skipped; skipped ones follow, in the order they were skipped. */
export function currentTask(list: TaskCard[], skipped: TaskKind[]): TaskCard | null {
  const fresh = list.filter((c) => !skipped.includes(c.kind));
  const later = skipped.map((k) => list.find((c) => c.kind === k)).filter((c): c is TaskCard => !!c);
  return fresh[0] ?? later[0] ?? null;
}
