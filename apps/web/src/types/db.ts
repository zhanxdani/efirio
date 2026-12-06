// Row types the client reads (subset of supabase/migrations).
// TODO(spec): replace with `supabase gen types typescript --local` once a local Supabase stack exists.
export const ACCENTS = ["lime", "cobalt", "violet", "emerald", "fuchsia", "powder"] as const;
export type Accent = (typeof ACCENTS)[number];

export const SCENES = ["today", "task", "camera", "ration", "research", "scripts", "script", "locations", "shoot", "settings"] as const;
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
  niche: string | null;
  blog_tone: string | null;
  ig_username: string | null;
  digest_time: string;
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

// --- content (SPEC §4.7, §4.8): the same shapes the server sends with its scenes ------------------

export type TopicColor = "a" | "b" | "c";
export type ScriptStatus = "writing" | "ready" | "sent" | "shot" | "archived" | "failed";

export interface ScriptCard {
  id: number;
  title: string;
  status: ScriptStatus;
  duration_sec: number;
  topic_id: number | null;
}

export interface TopicView {
  id: number;
  title: string;
  why: string;
  color: TopicColor;
  source: "research" | "niche";
  script: ScriptCard | null;
}

export interface TodayView {
  day: string;
  topics: TopicView[];
  extra: ScriptCard[];
  writing: number;
  /** Pending background jobs, watched until done (§7.5). */
  jobs?: JobLite[];
  shot: number;
  total: number;
  /** Three stories of the day (pocket Efi), by n; empty until the topics are written. */
  stories: StoryCard[];
  /** created_at of the day's first topic (the menu dot); null when there are none or the server did not say. */
  topicsAt: string | null;
}

/** One story of the day: what to show and the exact words (10–15 s). */
export interface StoryCard {
  id: number;
  n: number;
  show: string;
  text: string;
  status: "ready" | "shot";
}

/** An idea from the box (копилка идей), newest first. */
export interface IdeaCard {
  id: number;
  text: string;
  used_topic_id: number | null;
  created_at: string;
}

export interface ScriptsView {
  scripts: ScriptCard[];
  ready: number;
  writing: number;
  jobs?: JobLite[];
}

export interface Beat {
  label: string;
  /** The exact words said aloud; empty when the step is only an action. */
  text: string;
  /** What to do or show in the frame; older scripts have none (see splitBeat). */
  show?: string;
}

export interface ScriptFull {
  id: number;
  title: string;
  hook: string;
  beats: Beat[];
  cta: string;
  duration_sec: number;
  status: ScriptStatus;
}

export interface LocationCard {
  id: number;
  name: string;
  note: string | null;
  photo_url: string | null;
  reason?: string;
}

export interface JobLite {
  id: number;
  kind: "script" | "revise" | "topics";
  state: "queued" | "running" | "done" | "failed";
}

/** Scene data from voice-turn, checked by shape (the server is trusted, but not blindly). */
export function readContentScene(scene: Scene, data: unknown):
  | { today: TodayView }
  | { scripts: ScriptsView }
  | { script: ScriptFull }
  | { locations: LocationCard[] }
  | null {
  if (!isObj(data)) return null;
  if (scene === "today" && isObj(data.today) && Array.isArray(data.today.topics)) {
    const t = data.today;
    return {
      today: {
        ...(t as unknown as TodayView),
        stories: Array.isArray(t.stories) ? (t.stories as StoryCard[]) : [],
        topicsAt: typeof t.topicsAt === "string" ? t.topicsAt : null,
      },
    };
  }
  if (scene === "scripts" && isObj(data.scripts) && Array.isArray(data.scripts.scripts)) return { scripts: data.scripts as unknown as ScriptsView };
  if ((scene === "script" || scene === "shoot") && isObj(data.script) && Array.isArray(data.script.beats)) {
    return { script: data.script as unknown as ScriptFull };
  }
  if (scene === "locations" && Array.isArray(data.locations)) return { locations: data.locations as LocationCard[] };
  return null;
}

// --- research (SPEC §4.9, F-44, F-49): the shapes of the `research` scene ---------------------------------

export type RunState = "queued" | "collecting" | "transcribing" | "analyzing" | "done" | "failed";
export type CompetitorStatus = "active" | "not_found" | "private" | "paused";

export interface CompetitorLite {
  username: string;
  status: CompetitorStatus;
}

/** One reel of a competitor: numbers, caption and the link to the original; no media (F-49). */
export interface ResearchBar {
  id: number;
  username: string;
  views: number;
  likes: number | null;
  comments: number | null;
  posted_at: string | null;
  url: string;
  caption: string | null;
  strong: boolean;
  /** The topic this reel proves (its colour group), or null. */
  topic: TopicColor | null;
}

export interface ResearchTopic {
  id: number;
  title: string;
  why: string;
  color: TopicColor;
  evidence: number[];
}

export interface ResearchView {
  competitors: CompetitorLite[];
  run: { state: RunState; kind: "first" | "nightly" | "manual"; started_at: string; finished_at: string | null; error: string | null } | null;
  count: number;
  strong: number;
  bars: ResearchBar[];
  topics: ResearchTopic[];
}

/** Narrows the `data` of a `scene: research` event. */
export function readResearchScene(data: unknown): ResearchView | null {
  if (!isObj(data) || !isObj(data.research)) return null;
  const r = data.research;
  if (!Array.isArray(r.competitors) || !Array.isArray(r.bars) || !Array.isArray(r.topics) || typeof r.count !== "number") return null;
  return r as unknown as ResearchView;
}

/** «Проверь кадр» (laptop studio): the answer of app-actions frame_check. */
export type FrameCheckKey = "light" | "background" | "face";

export interface FrameCheckItem {
  key: FrameCheckKey;
  ok: boolean;
  note: string;
  /** A cell of the 3×3 grid (1–9, left to right, top to bottom), or null. */
  cell: number | null;
}

export interface FrameCheck {
  summary: string;
  /** light, background, face, in this order. */
  checks: FrameCheckItem[];
}

/** «Место» (pocket Efi): the answer of app-actions place_check, one rear-camera frame. */
export type PlaceMarkKey = "light" | "background";

export interface PlaceMark {
  key: PlaceMarkKey;
  note: string;
  /** A cell of the 3×3 grid (1–9, left to right, top to bottom). */
  cell: number;
}

export interface PlaceCheck {
  summary: string;
  /** A short name for the place, may be empty. */
  name: string;
  marks: PlaceMark[];
}

/** «Еда по фото»: what app-actions food_photo wrote, the new ration and the soft mode flag. */
export interface FoodPhotoResult {
  items: FoodEntry[];
  ration: RationView;
  soft: boolean;
}

/** One of the voices to choose from in settings. */
export interface VoiceOption {
  key: string;
  label: string;
}
