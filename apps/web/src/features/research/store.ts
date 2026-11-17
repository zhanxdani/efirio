// Competitor research on the client (SPEC §4.9, F-44, F-49). The scene data arrives with `scene: research` events
// or is read under RLS: competitors (own rows, the client adds and deletes them), the latest run, today's research
// topics and the reels of the own competitors. Starting a run goes through app-actions (research_run).
import { create } from "zustand";
import { appAction } from "../../shared/lib/api";
import { supabase } from "../../shared/lib/supabase";
import type { CompetitorLite, ResearchBar, ResearchTopic, ResearchView } from "../../types/db";
import { localDay } from "../ration/store";

export const MAX_COMPETITORS = 10;
export const BARS_MAX = 70;
const DAYS = 60;
const MIN_ACCOUNT_REELS = 5;
const OPEN = ["queued", "collecting", "transcribing", "analyzing"];

interface ResearchState {
  view: ResearchView | null;
  owner: { userId: string; timezone: string } | null;
  set: (v: ResearchView) => void;
  reset: () => void;
}

export const useResearch = create<ResearchState>((set) => ({
  view: null,
  owner: null,
  set: (view) => set({ view }),
  reset: () => set({ view: null, owner: null }),
}));

export const isOpen = (v: ResearchView | null) => !!v?.run && OPEN.includes(v.run.state);

/** «@Aidana.Vlog», a profile link or a bare name → «aidana.vlog»; null when it is not an Instagram name. */
export function normalizeUsername(raw: string): string | null {
  let s = raw.trim().toLowerCase();
  const m = s.match(/instagram\.com\/([^/?#\s]+)/);
  if (m) s = m[1]!;
  s = s.replace(/^@/, "").replace(/\/$/, "");
  return /^[a-z0-9._]{1,30}$/.test(s) ? s : null;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** The same rule as the server (§10.6): at least twice the account's median, an account needs five reels. */
export function strongIds(rows: { id: number; username: string; views: number | null }[]): Set<number> {
  const by = new Map<string, { id: number; views: number }[]>();
  for (const r of rows) if (r.views !== null) by.set(r.username, [...(by.get(r.username) ?? []), { id: r.id, views: r.views }]);
  const out = new Set<number>();
  for (const list of by.values()) {
    if (list.length < MIN_ACCOUNT_REELS) continue;
    const m = median(list.map((x) => x.views));
    for (const x of list) if (m > 0 && x.views >= 2 * m) out.add(x.id);
  }
  return out;
}

type VideoRow = { id: number; username: string; url: string; caption: string | null; posted_at: string | null; views: number | null; likes: number | null; comments: number | null };

export async function fetchResearch(userId: string, timezone: string): Promise<ResearchView> {
  const db = supabase();
  const day = localDay(new Date(), timezone);
  const [comp, run, topics] = await Promise.all([
    db.from("competitors").select("username, status").eq("user_id", userId).order("created_at"),
    db.from("research_runs").select("state, kind, started_at, finished_at, error").eq("user_id", userId)
      .order("started_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("topics").select("id, title, why, color, evidence_video_ids").eq("user_id", userId).eq("day", day)
      .eq("source", "research").order("color"),
  ]);
  if (comp.error) throw comp.error;
  if (run.error) throw run.error;
  if (topics.error) throw topics.error;
  const competitors = (comp.data ?? []) as CompetitorLite[];
  let videos: VideoRow[] = [];
  if (competitors.length) {
    const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
    // RLS: only reels of the own competitors (§8.1).
    const v = await db.from("videos").select("id, username, url, caption, posted_at, views, likes, comments")
      .eq("platform", "instagram").in("username", competitors.map((c) => c.username)).gte("posted_at", since).order("posted_at");
    if (v.error) throw v.error;
    videos = (v.data ?? []) as VideoRow[];
  }
  const strong = strongIds(videos);
  const research: ResearchTopic[] = ((topics.data ?? []) as { id: number; title: string; why: string; color: ResearchTopic["color"]; evidence_video_ids: number[] | null }[])
    .map((t) => ({ id: t.id, title: t.title, why: t.why, color: t.color, evidence: t.evidence_video_ids ?? [] }));
  const topicOf = new Map<number, ResearchTopic["color"]>();
  for (const t of research) for (const id of t.evidence) if (!topicOf.has(id)) topicOf.set(id, t.color);
  const bars: ResearchBar[] = videos.slice(-BARS_MAX).map((v) => ({
    id: v.id, username: v.username, views: v.views ?? 0, likes: v.likes, comments: v.comments, posted_at: v.posted_at, url: v.url,
    caption: v.caption ? v.caption.slice(0, 140) : null, strong: strong.has(v.id), topic: topicOf.get(v.id) ?? null,
  }));
  return {
    competitors,
    run: (run.data as ResearchView["run"]) ?? null,
    count: bars.length,
    strong: bars.filter((b) => b.strong).length,
    bars,
    topics: research,
  };
}

/** Reloads the scene data; a failure keeps the last good data. */
export async function refreshResearch(): Promise<void> {
  const owner = useResearch.getState().owner;
  if (!owner) return;
  try {
    useResearch.getState().set(await fetchResearch(owner.userId, owner.timezone));
  } catch {
    // the scene shows its error state only when it has nothing at all
  }
}

export type CompetitorError = "bad_name" | "duplicate" | "too_many" | "failed";

/** Adds a competitor under RLS (F-44): the format and the cap of 10 are also checked by the database. */
export async function addCompetitor(raw: string): Promise<CompetitorError | null> {
  const owner = useResearch.getState().owner;
  const username = normalizeUsername(raw);
  if (!username) return "bad_name";
  if (!owner) return "failed";
  const { error } = await supabase().from("competitors").insert({ user_id: owner.userId, username });
  if (error) {
    if (error.code === "23505") return "duplicate";
    if (error.code === "23514" && /limit reached/.test(error.message)) return "too_many";
    if (error.code === "23514") return "bad_name";
    return "failed";
  }
  await refreshResearch();
  return null;
}

export async function removeCompetitor(username: string): Promise<boolean> {
  const owner = useResearch.getState().owner;
  if (!owner) return false;
  const { error } = await supabase().from("competitors").delete().eq("user_id", owner.userId).eq("username", username);
  if (error) return false;
  await refreshResearch();
  return true;
}

async function token(): Promise<string> {
  const { data } = await supabase().auth.getSession();
  const t = data.session?.access_token;
  if (!t) throw new Error("no session");
  return t;
}

/** research_run (§9.5): the first run or a manual one; the server picks which and checks limits. */
export async function runResearch(): Promise<void> {
  const r = await appAction<{ research: ResearchView }>("research_run", {}, await token());
  useResearch.getState().set(r.research);
}

export const POLL_MS = 10_000;
