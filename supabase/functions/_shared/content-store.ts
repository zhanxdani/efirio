// Data access for topics, scripts, jobs and places (SPEC §8, §4.7, §4.8). Part of the Store; the Supabase
// implementation is below, the in-memory one is in testing.ts.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type {
  DigestCandidate,
  IdeaRow,
  JobKind,
  JobRow,
  JobState,
  LocationRow,
  NewScript,
  NewStory,
  NewTopic,
  ScriptBody,
  ScriptRow,
  ScriptStatus,
  StoryRow,
  TopicRow,
} from "./types.ts";

export type ScriptPatch = Partial<ScriptBody> & {
  status?: ScriptStatus;
  revision?: number;
  history?: ScriptBody[];
};

export interface ContentStore {
  topicsForDay(userId: string, day: string): Promise<TopicRow[]>;
  insertTopics(userId: string, rows: NewTopic[]): Promise<TopicRow[]>;

  /** Stories of the day (pocket Efi §7). A repeated (user_id, day, n) is skipped; returns the rows written. */
  insertStories(userId: string, rows: NewStory[]): Promise<StoryRow[]>;
  /** By n. */
  storiesForDay(userId: string, day: string): Promise<StoryRow[]>;

  /** Newest first. `day` limits to that day; archived scripts are left out unless asked for. */
  listScripts(userId: string, opts: { day?: string; limit: number; includeArchived?: boolean }): Promise<ScriptRow[]>;
  getScript(userId: string, id: number): Promise<ScriptRow | null>;
  insertScript(userId: string, row: NewScript): Promise<ScriptRow>;
  updateScript(userId: string, id: number, patch: ScriptPatch): Promise<ScriptRow | null>;

  createJob(userId: string, kind: JobKind, payload: Record<string, unknown>): Promise<JobRow>;
  /** With userId: only that user's job. */
  getJob(id: number, userId?: string): Promise<JobRow | null>;
  /** Compare-and-set to running: a queued job, or a running one not touched since `staleBefore`. */
  claimJob(id: number, staleBefore: string): Promise<boolean>;
  finishJob(id: number, state: Extract<JobState, "done" | "failed">, result: Record<string, unknown> | null, error: string | null): Promise<void>;
  /** Jobs of these kinds created since `sinceIso` (daily_script_jobs, F-57). */
  countJobsSince(userId: string, sinceIso: string, kinds: JobKind[]): Promise<number>;
  /** Queued or running jobs of this user (the «пишу…» cards). */
  pendingJobs(userId: string): Promise<JobRow[]>;
  /** Jobs jobs-tick should pick up: queued and not touched since `queuedBefore`, or running since `runningBefore`. */
  stuckJobs(queuedBefore: string, runningBefore: string, limit: number): Promise<JobRow[]>;

  listLocations(userId: string): Promise<LocationRow[]>;
  addLocation(userId: string, name: string, note: string | null): Promise<LocationRow>;
  setLocationPhoto(userId: string, id: number, path: string): Promise<void>;
  /** Private bucket `locations` (§8.2). */
  putLocationPhoto(path: string, jpeg: Uint8Array): Promise<void>;
  /** Signed URLs for 10 minutes, by path. */
  signLocationPhotos(paths: string[]): Promise<Record<string, string>>;

  digestCandidates(): Promise<DigestCandidate[]>;
  markDigestSent(userId: string, day: string): Promise<void>;

  /** The idea bank (pocket Efi §6). duplicate returns the stored idea; full (100, the ideas_cap trigger) returns null. */
  addIdea(userId: string, text: string): Promise<{ status: "added" | "duplicate" | "full"; idea: IdeaRow | null }>;
  /** Newest first. */
  ideas(userId: string, limit: number): Promise<IdeaRow[]>;
  /** Newest first, not yet used in a topic. */
  unusedIdeas(userId: string, limit: number): Promise<IdeaRow[]>;
  countIdeas(userId: string): Promise<number>;
  deleteIdea(userId: string, id: number): Promise<boolean>;
  markIdeaUsed(userId: string, ideaId: number, topicId: number): Promise<void>;
}

const TOPIC_COLUMNS = "id, day, title, why, color, source, evidence_video_ids, idea_id, created_at";
const STORY_COLUMNS = "id, day, n, topic_id, show, text, status";
const SCRIPT_COLUMNS =
  "id, topic_id, day, title, hook, beats, cta, duration_sec, revision, history, status, created_at, updated_at";
const JOB_COLUMNS = "id, user_id, kind, payload, state, result, error, created_at, updated_at";
const LOCATION_COLUMNS = "id, name, note, photo_path, created_at";
const IDEA_COLUMNS = "id, text, used_topic_id, created_at";
/** The same key as the ideas_user_text_key index: lower(btrim(text)). */
export const ideaKey = (text: string) => text.trim().toLowerCase();
export const SIGNED_URL_SECONDS = 600;

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

export function supabaseContentStore(db: SupabaseClient): ContentStore {
  return {
    async topicsForDay(userId, day) {
      const res = await db.from("topics").select(TOPIC_COLUMNS)
        .eq("user_id", userId).eq("day", day).order("color");
      return must(res, "topicsForDay") as TopicRow[];
    },
    async insertTopics(userId, rows) {
      const res = await db.from("topics").insert(rows.map((r) => ({ ...r, user_id: userId })))
        .select(TOPIC_COLUMNS);
      return must(res, "insertTopics") as TopicRow[];
    },

    async insertStories(userId, rows) {
      if (rows.length === 0) return [];
      const res = await db.from("stories").upsert(rows.map((r) => ({ ...r, user_id: userId })), {
        onConflict: "user_id,day,n", ignoreDuplicates: true,
      }).select(STORY_COLUMNS);
      return must(res, "insertStories") as StoryRow[];
    },
    async storiesForDay(userId, day) {
      const res = await db.from("stories").select(STORY_COLUMNS).eq("user_id", userId).eq("day", day).order("n");
      return must(res, "storiesForDay") as StoryRow[];
    },

    async listScripts(userId, opts) {
      let q = db.from("scripts").select(SCRIPT_COLUMNS).eq("user_id", userId);
      if (opts.day) q = q.eq("day", opts.day);
      if (!opts.includeArchived) q = q.neq("status", "archived");
      const res = await q.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(opts.limit);
      return must(res, "listScripts") as ScriptRow[];
    },
    async getScript(userId, id) {
      const res = await db.from("scripts").select(SCRIPT_COLUMNS).eq("user_id", userId).eq("id", id).maybeSingle();
      return must(res, "getScript") as ScriptRow | null;
    },
    async insertScript(userId, row) {
      const res = await db.from("scripts").insert({ ...row, user_id: userId, status: "ready" }).select(SCRIPT_COLUMNS).single();
      return must(res, "insertScript") as ScriptRow;
    },
    async updateScript(userId, id, patch) {
      const res = await db.from("scripts").update(patch).eq("user_id", userId).eq("id", id).select(SCRIPT_COLUMNS).maybeSingle();
      return must(res, "updateScript") as ScriptRow | null;
    },

    async createJob(userId, kind, payload) {
      const res = await db.from("jobs").insert({ user_id: userId, kind, payload }).select(JOB_COLUMNS).single();
      return must(res, "createJob") as JobRow;
    },
    async getJob(id, userId) {
      let q = db.from("jobs").select(JOB_COLUMNS).eq("id", id);
      if (userId) q = q.eq("user_id", userId);
      const res = await q.maybeSingle();
      return must(res, "getJob") as JobRow | null;
    },
    async claimJob(id, staleBefore) {
      const { data, error } = await db.from("jobs").update({ state: "running" }).eq("id", id)
        .or(`state.eq.queued,and(state.eq.running,updated_at.lt.${staleBefore})`).select("id");
      if (error) throw new Error(`claimJob: ${error.message}`);
      return (data ?? []).length === 1;
    },
    async finishJob(id, state, result, error) {
      const res = await db.from("jobs").update({ state, result, error }).eq("id", id);
      if (res.error) throw new Error(`finishJob: ${res.error.message}`);
    },
    async countJobsSince(userId, sinceIso, kinds) {
      const { count, error } = await db.from("jobs").select("id", { count: "exact", head: true })
        .eq("user_id", userId).gte("created_at", sinceIso).in("kind", kinds);
      if (error) throw new Error(`countJobsSince: ${error.message}`);
      return count ?? 0;
    },
    async pendingJobs(userId) {
      const res = await db.from("jobs").select(JOB_COLUMNS).eq("user_id", userId).in("state", ["queued", "running"])
        .order("created_at");
      return must(res, "pendingJobs") as JobRow[];
    },
    async stuckJobs(queuedBefore, runningBefore, limit) {
      const res = await db.from("jobs").select(JOB_COLUMNS)
        .or(`and(state.eq.queued,updated_at.lt.${queuedBefore}),and(state.eq.running,updated_at.lt.${runningBefore})`)
        .order("updated_at").limit(limit);
      return must(res, "stuckJobs") as JobRow[];
    },

    async listLocations(userId) {
      const res = await db.from("locations").select(LOCATION_COLUMNS).eq("user_id", userId).order("created_at");
      return must(res, "listLocations") as LocationRow[];
    },
    async addLocation(userId, name, note) {
      const res = await db.from("locations").insert({ user_id: userId, name, note }).select(LOCATION_COLUMNS).single();
      return must(res, "addLocation") as LocationRow;
    },
    async setLocationPhoto(userId, id, path) {
      const res = await db.from("locations").update({ photo_path: path }).eq("user_id", userId).eq("id", id);
      if (res.error) throw new Error(`setLocationPhoto: ${res.error.message}`);
    },
    async putLocationPhoto(path, jpeg) {
      const { error } = await db.storage.from("locations").upload(path, jpeg, { contentType: "image/jpeg", upsert: true });
      if (error) throw new Error(`putLocationPhoto: ${error.message}`);
    },
    async signLocationPhotos(paths) {
      if (paths.length === 0) return {};
      const { data, error } = await db.storage.from("locations").createSignedUrls(paths, SIGNED_URL_SECONDS);
      if (error) throw new Error(`signLocationPhotos: ${error.message}`);
      const out: Record<string, string> = {};
      for (const d of data ?? []) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
      return out;
    },

    async digestCandidates() {
      const res = await db.from("profiles").select("id, telegram_id, timezone, digest_time, digest_sent_on, niche")
        .eq("status", "active").eq("notifications", true).eq("bot_blocked", false);
      return must(res, "digestCandidates") as DigestCandidate[];
    },
    async markDigestSent(userId, day) {
      const res = await db.from("profiles").update({ digest_sent_on: day }).eq("id", userId);
      if (res.error) throw new Error(`markDigestSent: ${res.error.message}`);
    },

    async addIdea(userId, text) {
      const ins = await db.from("ideas").insert({ user_id: userId, text }).select(IDEA_COLUMNS).single();
      if (!ins.error) return { status: "added", idea: ins.data as IdeaRow };
      // 23514: the ideas_cap trigger (100) or the length check (callers check the length first)
      if (ins.error.code === "23514") return { status: "full", idea: null };
      if (ins.error.code !== "23505") throw new Error(`addIdea: ${ins.error.message}`);
      // 23505: the same idea is already in the bank; find it (at most 100 rows)
      const res = await db.from("ideas").select(IDEA_COLUMNS).eq("user_id", userId);
      const rows = must(res, "addIdea") as IdeaRow[];
      return { status: "duplicate", idea: rows.find((r) => ideaKey(r.text) === ideaKey(text)) ?? null };
    },
    async ideas(userId, limit) {
      const res = await db.from("ideas").select(IDEA_COLUMNS).eq("user_id", userId)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
      return must(res, "ideas") as IdeaRow[];
    },
    async unusedIdeas(userId, limit) {
      const res = await db.from("ideas").select(IDEA_COLUMNS).eq("user_id", userId).is("used_topic_id", null)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
      return must(res, "unusedIdeas") as IdeaRow[];
    },
    async countIdeas(userId) {
      const { count, error } = await db.from("ideas").select("id", { count: "exact", head: true }).eq("user_id", userId);
      if (error) throw new Error(`countIdeas: ${error.message}`);
      return count ?? 0;
    },
    async deleteIdea(userId, id) {
      const res = await db.from("ideas").delete().eq("id", id).eq("user_id", userId).select("id");
      return (must(res, "deleteIdea") as { id: number }[]).length === 1;
    },
    async markIdeaUsed(userId, ideaId, topicId) {
      const res = await db.from("ideas").update({ used_topic_id: topicId }).eq("id", ideaId).eq("user_id", userId);
      if (res.error) throw new Error(`markIdeaUsed: ${res.error.message}`);
    },
  };
}
