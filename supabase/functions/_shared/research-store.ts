// Data access for competitors, reels and research runs (SPEC §8, §4.9). Part of the Store.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { CompetitorRow, CompetitorStatus, NewVideo, ResearchKind, ResearchRun, RunPatch, VideoRow } from "./types.ts";

export interface ResearchStore {
  listCompetitors(userId: string): Promise<CompetitorRow[]>;
  /** Throws on the cap of 10 (trigger) and on a duplicate. */
  addCompetitor(userId: string, username: string): Promise<CompetitorRow>;
  removeCompetitor(userId: string, username: string): Promise<boolean>;
  setCompetitorStatus(userId: string, username: string, status: CompetitorStatus, collectedAt?: string): Promise<void>;

  /** Inserts new reels and refreshes the numbers of known ones; returns the rows and which ids are new. */
  upsertVideos(rows: NewVideo[]): Promise<{ rows: VideoRow[]; newIds: number[] }>;
  /** Reels of these accounts posted since `sinceIso` (null: all). */
  videosOf(usernames: string[], sinceIso: string | null): Promise<VideoRow[]>;
  getVideos(ids: number[]): Promise<VideoRow[]>;
  setTranscript(videoId: number, text: string, lang: string | null): Promise<void>;

  createRun(userId: string, kind: ResearchKind): Promise<ResearchRun>;
  getRun(id: number, userId?: string): Promise<ResearchRun | null>;
  latestRun(userId: string): Promise<ResearchRun | null>;
  /** Unfinished runs, oldest touched first. */
  /** Open runs not touched since `staleBefore` (a step in progress has just touched its run). */
  openRuns(limit: number, staleBefore: string): Promise<ResearchRun[]>;
  /** A lease for one step: compare-and-set on (state, updated_at); false when another call took the run. */
  claimRun(id: number, state: ResearchRun["state"], updatedAt: string): Promise<boolean>;
  /** Compare-and-set on the state: true when this call made the change. */
  advanceRun(id: number, from: ResearchRun["state"], patch: RunPatch): Promise<boolean>;
  runsSince(userId: string, sinceIso: string): Promise<ResearchRun[]>;
  /** Active bloggers with at least one active competitor (the nightly run, §9.6.3). */
  researchCandidates(): Promise<{ id: string; timezone: string }[]>;
}

const RUN_COLUMNS = "id, user_id, kind, state, apify_run_id, batch_id, video_ids, stats, error, started_at, updated_at, finished_at";
const VIDEO_COLUMNS = "id, platform, external_id, username, url, caption, posted_at, duration_sec, views, likes, comments, transcript, transcribed_at";

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const video = (r: VideoRow): VideoRow => ({ ...r, views: num(r.views), likes: num(r.likes), comments: num(r.comments) });

export function supabaseResearchStore(db: SupabaseClient): ResearchStore {
  return {
    async listCompetitors(userId) {
      const res = await db.from("competitors").select("id, username, status, last_collected_at").eq("user_id", userId).order("created_at");
      return must(res, "listCompetitors") as CompetitorRow[];
    },
    async addCompetitor(userId, username) {
      const res = await db.from("competitors").insert({ user_id: userId, platform: "instagram", username })
        .select("id, username, status, last_collected_at").single();
      return must(res, "addCompetitor") as CompetitorRow;
    },
    async removeCompetitor(userId, username) {
      const { data, error } = await db.from("competitors").delete().eq("user_id", userId).eq("username", username).select("id");
      if (error) throw new Error(`removeCompetitor: ${error.message}`);
      return (data ?? []).length > 0;
    },
    async setCompetitorStatus(userId, username, status, collectedAt) {
      const res = await db.from("competitors").update({ status, ...(collectedAt ? { last_collected_at: collectedAt } : {}) })
        .eq("user_id", userId).eq("username", username);
      if (res.error) throw new Error(`setCompetitorStatus: ${res.error.message}`);
    },

    async upsertVideos(rows) {
      if (rows.length === 0) return { rows: [], newIds: [] };
      const ids = rows.map((r) => r.external_id);
      const known = must(await db.from("videos").select("external_id").eq("platform", "instagram").in("external_id", ids), "known videos") as
        { external_id: string }[];
      const knownSet = new Set(known.map((k) => k.external_id));
      const res = await db.from("videos").upsert(rows, { onConflict: "platform,external_id" }).select(VIDEO_COLUMNS);
      const out = (must(res, "upsertVideos") as VideoRow[]).map(video);
      return { rows: out, newIds: out.filter((r) => !knownSet.has(r.external_id)).map((r) => r.id) };
    },
    async videosOf(usernames, sinceIso) {
      let q = db.from("videos").select(VIDEO_COLUMNS).eq("platform", "instagram").in("username", usernames);
      if (sinceIso) q = q.gte("posted_at", sinceIso);
      const res = await q.order("posted_at");
      return (must(res, "videosOf") as VideoRow[]).map(video);
    },
    async getVideos(ids) {
      if (ids.length === 0) return [];
      const res = await db.from("videos").select(VIDEO_COLUMNS).in("id", ids);
      return (must(res, "getVideos") as VideoRow[]).map(video);
    },
    async setTranscript(videoId, text, lang) {
      const res = await db.from("videos").update({ transcript: text, transcript_lang: lang, transcribed_at: new Date().toISOString() }).eq("id", videoId);
      if (res.error) throw new Error(`setTranscript: ${res.error.message}`);
    },

    async createRun(userId, kind) {
      const res = await db.from("research_runs").insert({ user_id: userId, kind }).select(RUN_COLUMNS).single();
      return must(res, "createRun") as ResearchRun;
    },
    async getRun(id, userId) {
      let q = db.from("research_runs").select(RUN_COLUMNS).eq("id", id);
      if (userId) q = q.eq("user_id", userId);
      return must(await q.maybeSingle(), "getRun") as ResearchRun | null;
    },
    async latestRun(userId) {
      const res = await db.from("research_runs").select(RUN_COLUMNS).eq("user_id", userId).order("started_at", { ascending: false }).limit(1).maybeSingle();
      return must(res, "latestRun") as ResearchRun | null;
    },
    async openRuns(limit, staleBefore) {
      const res = await db.from("research_runs").select(RUN_COLUMNS).in("state", ["queued", "collecting", "transcribing", "analyzing"])
        .lt("updated_at", staleBefore).order("updated_at").limit(limit);
      return must(res, "openRuns") as ResearchRun[];
    },
    async claimRun(id, state, updatedAt) {
      // The research_runs_touch trigger sets updated_at = now(): the row changes, so a second claim misses.
      const { data, error } = await db.from("research_runs").update({ state }).eq("id", id).eq("state", state)
        .eq("updated_at", updatedAt).select("id");
      if (error) throw new Error(`claimRun: ${error.message}`);
      return (data ?? []).length === 1;
    },
    async advanceRun(id, from, patch) {
      const { data, error } = await db.from("research_runs").update(patch).eq("id", id).eq("state", from).select("id");
      if (error) throw new Error(`advanceRun: ${error.message}`);
      return (data ?? []).length === 1;
    },
    async runsSince(userId, sinceIso) {
      const res = await db.from("research_runs").select(RUN_COLUMNS).eq("user_id", userId).gte("started_at", sinceIso).order("started_at");
      return must(res, "runsSince") as ResearchRun[];
    },
    async researchCandidates() {
      const res = await db.from("competitors").select("user_id, profiles!inner(id, timezone, status)").eq("status", "active")
        .eq("profiles.status", "active");
      const rows = must(res, "researchCandidates") as unknown as { user_id: string; profiles: { id: string; timezone: string } }[];
      const seen = new Map<string, string>();
      for (const r of rows) seen.set(r.user_id, r.profiles.timezone);
      return [...seen].map(([id, timezone]) => ({ id, timezone }));
    },
  };
}
