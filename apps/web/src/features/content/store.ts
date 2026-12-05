// Topics, scripts, places and the teleprompter on the client (SPEC §4.7, §4.8, §7.2, §7.5). Scene data arrives with
// `scene` events from voice-turn or from RLS reads (manual navigation); writing a script, a revision, Telegram
// and saving a place go through app-actions. Background jobs are watched by Realtime and a light poll.
import { create } from "zustand";
import { appAction, saveLocationAction } from "../../shared/lib/api";
import { supabase } from "../../shared/lib/supabase";
import type { JobLite, LocationCard, ScriptCard, ScriptFull, ScriptsView, TodayView, TopicView } from "../../types/db";
import { localDay } from "../ration/store";
import { splitBeat } from "../studio/words";

/** The teleprompter steps (F-42): the hook, every beat, the call to action. `text` is the words said aloud. */
export interface Step {
  label: string;
  show: string;
  text: string;
}

export function stepsOf(s: ScriptFull): Step[] {
  const beats = s.beats.map((b) => {
    const { show, say } = splitBeat(b);
    return { label: b.label, show, text: say };
  });
  return [{ label: "хук", show: "", text: s.hook }, ...beats, { label: "призыв", show: "", text: s.cta }];
}

interface ContentState {
  today: TodayView | null;
  scripts: ScriptsView | null;
  /** The script open in `script` or `shoot`. */
  script: ScriptFull | null;
  locations: LocationCard[] | null;
  /** Jobs we started or saw pending: watched until done (§7.5). */
  jobs: JobLite[];
  /** Teleprompter position and when the current step started (for its timer). */
  step: number;
  stepAt: number;
  owner: { userId: string; timezone: string } | null;
  setToday: (v: TodayView) => void;
  setScripts: (v: ScriptsView) => void;
  setScript: (s: ScriptFull | null) => void;
  setLocations: (l: LocationCard[]) => void;
  watch: (j: JobLite) => void;
  goStep: (delta: number) => void;
  reset: () => void;
}

export const useContent = create<ContentState>((set) => ({
  today: null,
  scripts: null,
  script: null,
  locations: null,
  jobs: [],
  step: 0,
  stepAt: Date.now(),
  owner: null,
  setToday: (today) => {
    set({ today });
    for (const j of today.jobs ?? []) useContent.getState().watch(j);
  },
  setScripts: (scripts) => {
    set({ scripts });
    for (const j of scripts.jobs ?? []) useContent.getState().watch(j);
  },
  setScript: (script) => set((s) => (script?.id === s.script?.id ? { script } : { script, step: 0, stepAt: Date.now() })),
  setLocations: (locations) => set({ locations }),
  watch: (j) => set((s) => (s.jobs.some((x) => x.id === j.id) ? {} : { jobs: [...s.jobs, j] })),
  goStep: (delta) =>
    set((s) => {
      const max = s.script ? stepsOf(s.script).length - 1 : 0;
      const step = Math.min(max, Math.max(0, s.step + delta));
      return step === s.step ? {} : { step, stepAt: Date.now() };
    }),
  reset: () => set({ today: null, scripts: null, script: null, locations: null, jobs: [], step: 0, owner: null }),
}));

// --- RLS reads (manual navigation) -----------------------------------------------------------------

const CARD_COLUMNS = "id, title, status, duration_sec, topic_id";
const FULL_COLUMNS = "id, title, hook, beats, cta, duration_sec, status";
const PENDING = ["queued", "running"];

async function pendingJobs(userId: string): Promise<JobLite[]> {
  const { data, error } = await supabase().from("jobs").select("id, kind, state").eq("user_id", userId).in("state", PENDING);
  if (error) throw error;
  return (data ?? []) as JobLite[];
}

export async function fetchToday(userId: string, timezone: string): Promise<TodayView> {
  const day = localDay(new Date(), timezone);
  const db = supabase();
  const [topics, scripts, jobs] = await Promise.all([
    db.from("topics").select("id, title, why, color, source").eq("user_id", userId).eq("day", day).order("color"),
    db.from("scripts").select(CARD_COLUMNS).eq("user_id", userId).eq("day", day).neq("status", "archived").order("id"),
    pendingJobs(userId),
  ]);
  if (topics.error) throw topics.error;
  if (scripts.error) throw scripts.error;
  const cards = (scripts.data ?? []) as ScriptCard[];
  const rows: TopicView[] = ((topics.data ?? []) as Omit<TopicView, "script">[]).map((t) => ({
    ...t, script: cards.find((c) => c.topic_id === t.id) ?? null,
  }));
  const extra = cards.filter((c) => c.topic_id === null);
  const all = [...rows.map((r) => r.script).filter((c): c is ScriptCard => c !== null), ...extra];
  for (const j of jobs) useContent.getState().watch(j);
  return { day, topics: rows, extra, writing: jobs.length, shot: all.filter((c) => c.status === "shot").length, total: all.length };
}

export async function fetchScripts(userId: string): Promise<ScriptsView> {
  const [scripts, jobs] = await Promise.all([
    supabase().from("scripts").select(CARD_COLUMNS).eq("user_id", userId).neq("status", "archived")
      .order("created_at", { ascending: false }).limit(20),
    pendingJobs(userId),
  ]);
  if (scripts.error) throw scripts.error;
  for (const j of jobs) useContent.getState().watch(j);
  const cards = (scripts.data ?? []) as ScriptCard[];
  return {
    scripts: cards,
    ready: cards.filter((c) => c.status === "ready" || c.status === "sent").length,
    writing: jobs.filter((j) => j.kind !== "topics").length,
  };
}

export async function fetchScript(id: number): Promise<ScriptFull | null> {
  const { data, error } = await supabase().from("scripts").select(FULL_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  return (data as ScriptFull | null) ?? null;
}

export async function fetchLocations(userId: string): Promise<LocationCard[]> {
  const db = supabase();
  const { data, error } = await db.from("locations").select("id, name, note, photo_path").eq("user_id", userId).order("created_at");
  if (error) throw error;
  const rows = (data ?? []) as { id: number; name: string; note: string | null; photo_path: string | null }[];
  const paths = rows.map((r) => r.photo_path).filter((p): p is string => !!p);
  const urls: Record<string, string> = {};
  if (paths.length) {
    // Own files only (storage policy of stage 0); the links live 10 minutes (§8.2).
    const signed = await db.storage.from("locations").createSignedUrls(paths, 600);
    for (const s of signed.data ?? []) if (s.path && s.signedUrl) urls[s.path] = s.signedUrl;
  }
  return rows.map((r) => ({ id: r.id, name: r.name, note: r.note, photo_url: r.photo_path ? urls[r.photo_path] ?? null : null }));
}

/** Reloads what the open scene shows. Failures keep the last good data. */
export async function refreshContent(what: ("today" | "scripts" | "locations")[]): Promise<void> {
  const owner = useContent.getState().owner;
  if (!owner) return;
  const s = useContent.getState();
  await Promise.all(what.map(async (w) => {
    try {
      if (w === "today") s.setToday(await fetchToday(owner.userId, owner.timezone));
      if (w === "scripts") s.setScripts(await fetchScripts(owner.userId));
      if (w === "locations") s.setLocations(await fetchLocations(owner.userId));
    } catch {
      // the scene shows its error state only when it has nothing at all
    }
  }));
}

// --- writes ---------------------------------------------------------------------------------------

async function token(): Promise<string> {
  const { data } = await supabase().auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new Error("no session");
  return t;
}

interface JobAnswer {
  job: JobLite | null;
}

export async function requestScript(brief: string): Promise<void> {
  const r = await appAction<JobAnswer & { scripts: ScriptsView }>("script_request", { brief }, await token());
  if (r.job) useContent.getState().watch(r.job);
  useContent.getState().setScripts(r.scripts);
}

export async function reviseScript(id: number, instruction: string): Promise<void> {
  const r = await appAction<JobAnswer & { scripts: ScriptsView }>("script_revise", { id, instruction }, await token());
  if (r.job) useContent.getState().watch(r.job);
  useContent.getState().setScripts(r.scripts);
}

export async function prepareTopics(): Promise<void> {
  const r = await appAction<JobAnswer & { today: TodayView }>("topics_request", {}, await token());
  if (r.job) useContent.getState().watch(r.job);
  useContent.getState().setToday(r.today);
}

export async function sendToTelegram(ids: number[]): Promise<number> {
  const r = await appAction<{ sent: number }>("telegram_send", { kind: "scripts", ids }, await token());
  return r.sent;
}

export async function saveLocation(name: string, frame: Blob): Promise<void> {
  const r = await saveLocationAction<{ locations: LocationCard[] }>(name, frame, await token());
  useContent.getState().setLocations(r.locations);
}

/** «Снято» by hand or by voice (F-42): the client may change only the status (RLS, §8.1). */
export async function markShot(id: number): Promise<void> {
  const { error } = await supabase().from("scripts").update({ status: "shot" }).eq("id", id);
  if (error) throw error;
  const s = useContent.getState();
  if (s.script?.id === id) s.setScript({ ...s.script, status: "shot" });
  await refreshContent(["today"]);
}

// --- jobs (§7.5) ----------------------------------------------------------------------------------

export const POLL_MS = 4000;

/** States of the watched jobs; the finished ones are returned and dropped from the watch list. */
export async function checkJobs(): Promise<JobLite[]> {
  const ids = useContent.getState().jobs.map((j) => j.id);
  if (!ids.length) return [];
  const { data, error } = await supabase().from("jobs").select("id, kind, state").in("id", ids);
  if (error) return [];
  const rows = (data ?? []) as JobLite[];
  const finished = rows.filter((j) => j.state === "done" || j.state === "failed");
  if (finished.length) {
    useContent.setState((s) => ({ jobs: s.jobs.filter((j) => !finished.some((f) => f.id === j.id)) }));
  }
  return finished;
}
