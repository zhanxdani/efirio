// Topics, scripts, jobs, places and Telegram on the server (SPEC §4.7, §4.8, §7.5, §9.5, §9.6). Shared by the
// model tools (voice-turn), the manual actions (app-actions) and jobs-tick.
import type { ScriptWriter, StoryDraft, WriterProfile, WriterResult } from "./content.ts";
import { BRIEF_MAX, INSTRUCTION_MAX, SCRIPT_MODEL, validateScript, WriterError } from "./content.ts";
import { IDEAS_IN_PROMPT } from "./ideas.ts";
import { decideLimits } from "./limits.ts";
import type { LimitCode } from "./limits.ts";
import { localDay } from "./ration.ts";
import type { Store } from "./store.ts";
import { splitBeat } from "./script-words.ts";
import type { Tg } from "./telegram.ts";
import { TelegramError } from "./telegram.ts";
import type { JobKind, JobRow, LocationRow, Profile, ScriptBody, ScriptRow, StoryRow, TopicColor, TopicRow } from "./types.ts";
import { recordLlmUsage } from "./usage.ts";

export const TOPIC_COLORS: TopicColor[] = ["a", "b", "c"];
export const SCRIPT_JOB_KINDS: JobKind[] = ["script", "revise", "topics"];
/** A queued job not started within this time, or a running one silent this long, is picked up by jobs-tick. */
export const QUEUED_STALE_MS = 60_000;
export const RUNNING_STALE_MS = 3 * 60_000;
export const HISTORY_KEEP = 5;
export const MAX_LOCATIONS = 10;
export const LOCATION_PICKS = 3;
export const LOCATION_NAME_MAX = 60;
export const PHOTO_MAX_BYTES = 300_000;
export const SCRIPTS_LIST = 20;

export interface ContentCtx {
  store: Store;
  userId: string;
  profile: Profile;
  now: Date;
  writer: ScriptWriter;
  tg: Tg;
  /** Runs work after the response is sent (EdgeRuntime.waitUntil in the functions; tests collect it). */
  background: (p: Promise<unknown>) => void;
  /** The camera frame of this turn (save_location, F-40). */
  frame?: Uint8Array | null;
}

export const day = (ctx: Pick<ContentCtx, "now" | "profile">) => localDay(ctx.now, ctx.profile.timezone);

/** UTC instant of the blogger's local midnight today (limits count from it, §10.4). */
export function localMidnightIso(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  const offset = wall - Math.floor(now.getTime() / 1000) * 1000;
  return new Date(Date.UTC(n("year"), n("month") - 1, n("day")) - offset).toISOString();
}

export function writerProfile(p: Profile): WriterProfile {
  return { niche: p.niche, blog_tone: p.blog_tone, display_name: p.display_name ?? p.first_name, tone: p.tone };
}

// --- views (what the scenes show, §11.4) -----------------------------------------------------------

export interface ScriptCard {
  id: number;
  title: string;
  status: ScriptRow["status"];
  duration_sec: number;
  topic_id: number | null;
}

export interface TodayView {
  day: string;
  topics: (Pick<TopicRow, "id" | "title" | "why" | "color" | "source"> & { script: ScriptCard | null })[];
  /** Scripts of today that are not tied to a topic (written on request). */
  extra: ScriptCard[];
  /** Background jobs still writing («пишу…»). */
  writing: number;
  /** Their ids, so the client watches them at once (§7.5). */
  jobs: JobLite[];
  shot: number;
  total: number;
  /** Three stories of the day (pocket Efi §7), by n; empty until the night topics are written. */
  stories: StoryRow[];
}

export type JobLite = Pick<JobRow, "id" | "kind" | "state">;
const lite = (j: JobRow): JobLite => ({ id: j.id, kind: j.kind, state: j.state });

export interface ScriptsView {
  scripts: ScriptCard[];
  ready: number;
  writing: number;
  jobs: JobLite[];
}

const card = (s: ScriptRow): ScriptCard => ({ id: s.id, title: s.title, status: s.status, duration_sec: s.duration_sec, topic_id: s.topic_id });

export async function todayView(ctx: ContentCtx): Promise<TodayView> {
  const d = day(ctx);
  const [topics, scripts, pending, stories] = await Promise.all([
    ctx.store.topicsForDay(ctx.userId, d),
    ctx.store.listScripts(ctx.userId, { day: d, limit: SCRIPTS_LIST }),
    ctx.store.pendingJobs(ctx.userId),
    ctx.store.storiesForDay(ctx.userId, d),
  ]);
  // A research run of the day replaces the topics by niche (F-34): their scripts stay, as extra ones.
  const shown = topics.some((t) => t.source === "research") ? topics.filter((t) => t.source === "research") : topics;
  const shownIds = new Set(shown.map((t) => t.id));
  const byTopic = new Map(scripts.filter((s) => s.topic_id !== null).map((s) => [s.topic_id!, s]));
  const rows = shown.map((t) => ({
    id: t.id, title: t.title, why: t.why, color: t.color, source: t.source,
    script: byTopic.has(t.id) ? card(byTopic.get(t.id)!) : null,
  }));
  const extra = scripts.filter((s) => s.topic_id === null || !shownIds.has(s.topic_id)).map(card);
  const all = [...rows.map((r) => r.script).filter((s): s is ScriptCard => s !== null), ...extra];
  return {
    day: d, topics: rows, extra, writing: pending.length, jobs: pending.map(lite),
    shot: all.filter((s) => s.status === "shot").length, total: all.length, stories,
  };
}

export async function scriptsView(ctx: ContentCtx): Promise<ScriptsView> {
  const [scripts, pending] = await Promise.all([
    ctx.store.listScripts(ctx.userId, { limit: SCRIPTS_LIST }),
    ctx.store.pendingJobs(ctx.userId),
  ]);
  return {
    scripts: scripts.map(card),
    ready: scripts.filter((s) => s.status === "ready" || s.status === "sent").length,
    writing: pending.filter((j) => j.kind !== "topics").length,
    jobs: pending.map(lite),
  };
}

/** One line for the model about today's content (§7.4 state block). */
export function contentLine(v: TodayView): string {
  if (v.topics.length === 0 && v.total === 0) return v.writing ? "Темы на сегодня пишутся." : "Тем и сценариев на сегодня пока нет.";
  return `Темы на сегодня: ${v.topics.length}. Сценариев сегодня: ${v.total}, снято ${v.shot}.${v.writing ? ` В работе задач: ${v.writing}.` : ""}`;
}

/** Short Russian notes for the model, with ids it must not say aloud. */
export function todayNote(v: TodayView): string {
  if (v.topics.length === 0 && v.extra.length === 0) {
    return v.writing ? "Темы на сегодня ещё пишутся, будут через полминуты." : "Тем на сегодня нет.";
  }
  const lines = v.topics.map((t, i) => `${i + 1}. «${t.title}» — ${t.why}${t.script ? ` (сценарий id ${t.script.id}, ${statusWord(t.script.status)})` : ""}`);
  for (const s of v.extra) lines.push(`Ещё сценарий id ${s.id}: «${s.title}» (${statusWord(s.status)})`);
  return `Темы на сегодня (id не произносить):\n${lines.join("\n")}`;
}

const statusWord = (s: ScriptRow["status"]) =>
  ({ writing: "пишется", ready: "готов", sent: "отправлен", shot: "снят", archived: "в архиве", failed: "не получился" })[s];

export function scriptsNote(v: ScriptsView): string {
  if (v.scripts.length === 0) return v.writing ? "Сценарии ещё пишутся." : "Сценариев пока нет.";
  return `Сценарии (id не произносить):\n${v.scripts.map((s) => `id ${s.id}: «${s.title}», ${statusWord(s.status)}, ${s.duration_sec} с`).join("\n")}` +
    (v.writing ? `\nЕщё пишется: ${v.writing}.` : "");
}

// --- jobs (§7.5): start now in the background, jobs-tick picks up what got stuck --------------------

export type StartResult = { ok: true; job: JobRow } | { ok: false; code: LimitCode | "limit_scripts" };

/** Checks the pause, the cap and daily_script_jobs (F-57), creates the job and starts it after the response. */
export async function startJob(ctx: ContentCtx, kind: JobKind, payload: Record<string, unknown>): Promise<StartResult> {
  const [settings, spent, used] = await Promise.all([
    ctx.store.getSettings(),
    ctx.store.monthSpendUsd(),
    ctx.store.countJobsSince(ctx.userId, localMidnightIso(ctx.now, ctx.profile.timezone), SCRIPT_JOB_KINDS),
  ]);
  const limit = decideLimits(settings, spent, "paid", 0, ctx.now);
  if (!limit.ok) return { ok: false, code: limit.code };
  if (used >= settings.daily_script_jobs) return { ok: false, code: "limit_scripts" };
  const job = await ctx.store.createJob(ctx.userId, kind, payload);
  ctx.background(runJob(jobDeps(ctx), job.id).catch((e) => console.error("runJob", e instanceof Error ? e.message : e)));
  return { ok: true, job };
}

export interface JobDeps {
  store: Store;
  writer: ScriptWriter;
  now: () => Date;
}

const jobDeps = (ctx: ContentCtx): JobDeps => ({ store: ctx.store, writer: ctx.writer, now: () => ctx.now });

async function recordWriterUsage(deps: JobDeps, userId: string, r: WriterResult<unknown>) {
  const settings = await deps.store.getSettings();
  const model = r.model in settings.prices ? r.model : SCRIPT_MODEL; // an unknown fallback model is priced as Opus 5.5
  await recordLlmUsage(deps.store, userId, "llm_scripts", model, r.usage, settings.prices);
}

/** The idea a topic took: its number in the prompt (from 1) to the idea's id; out of the list or none → null. */
export function ideaIdFor(pick: number | null, ideaIds: number[]): number | null {
  if (pick === null || !Number.isInteger(pick) || pick < 1 || pick > ideaIds.length) return null;
  return ideaIds[pick - 1]!;
}

/**
 * After the topics of a day are stored (niche job or research): the stories of the day, only if the day has none
 * yet (the first writer wins), and the ideas the topics took are marked used.
 */
export async function saveDayExtras(store: Store, userId: string, day: string, topics: TopicRow[], stories: StoryDraft[]): Promise<void> {
  if (stories.length > 0 && (await store.storiesForDay(userId, day)).length === 0) {
    await store.insertStories(userId, stories.map((s, i) => ({ day, n: i + 1, show: s.show, text: s.text })));
  }
  for (const t of topics) {
    if (t.idea_id) await store.markIdeaUsed(userId, t.idea_id, t.id);
  }
}

/** Runs one job to the end (one step for jobs-tick). Returns false when someone else has it. */
export async function runJob(deps: JobDeps, jobId: number): Promise<boolean> {
  const staleBefore = new Date(deps.now().getTime() - RUNNING_STALE_MS).toISOString();
  if (!(await deps.store.claimJob(jobId, staleBefore))) return false;
  const job = await deps.store.getJob(jobId);
  if (!job) return false;
  const profile = await deps.store.getProfileById(job.user_id);
  if (!profile || profile.status === "blocked") {
    await deps.store.finishJob(jobId, "failed", null, "no active profile");
    return true;
  }
  const wp = writerProfile(profile);
  const today = localDay(deps.now(), profile.timezone);
  try {
    if (job.kind === "topics") {
      const existing = await deps.store.topicsForDay(job.user_id, today);
      if (existing.length > 0) {
        await deps.store.finishJob(jobId, "done", { topic_ids: existing.map((t) => t.id), skipped: true }, null);
        return true;
      }
      const ideas = await deps.store.unusedIdeas(job.user_id, IDEAS_IN_PROMPT);
      const ideaIds = ideas.map((i) => i.id);
      const r = await deps.writer.topics(wp, today, ideas);
      await recordWriterUsage(deps, job.user_id, r);
      const topics = await deps.store.insertTopics(job.user_id, r.value.topics.map((t, i) => ({
        day: today, title: t.title, why: t.why, color: TOPIC_COLORS[i]!, source: "niche" as const, idea_id: ideaIdFor(t.idea, ideaIds),
      })));
      const scripts: number[] = [];
      for (const [i, t] of topics.entries()) {
        const s = await deps.store.insertScript(job.user_id, { ...r.value.topics[i]!.script, topic_id: t.id, day: today });
        scripts.push(s.id);
      }
      await saveDayExtras(deps.store, job.user_id, today, topics, r.value.stories);
      await deps.store.finishJob(jobId, "done", { topic_ids: topics.map((t) => t.id), script_ids: scripts }, null);
    } else if (job.kind === "script") {
      const brief = String(job.payload.brief ?? "");
      const r = await deps.writer.script(wp, brief);
      await recordWriterUsage(deps, job.user_id, r);
      const s = await deps.store.insertScript(job.user_id, { ...r.value, topic_id: null, day: today });
      await deps.store.finishJob(jobId, "done", { script_id: s.id, title: s.title }, null);
    } else {
      const id = Number(job.payload.script_id);
      const current = await deps.store.getScript(job.user_id, id);
      if (!current) {
        await deps.store.finishJob(jobId, "failed", null, "script not found");
        return true;
      }
      const r = await deps.writer.revise(wp, bodyOf(current), String(job.payload.instruction ?? ""));
      await recordWriterUsage(deps, job.user_id, r);
      const history = [bodyOf(current), ...current.history].slice(0, HISTORY_KEEP);
      const s = await deps.store.updateScript(job.user_id, id, {
        ...r.value, history, revision: current.revision + 1, status: current.status === "shot" ? "shot" : "ready",
      });
      await deps.store.finishJob(jobId, "done", { script_id: id, title: s?.title ?? current.title, revision: current.revision + 1 }, null);
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("job failed", job.id, job.kind, message);
    await deps.store.finishJob(jobId, "failed", null, e instanceof WriterError ? message : "internal error");
  }
  return true;
}

export const bodyOf = (s: ScriptBody): ScriptBody =>
  ({ title: s.title, hook: s.hook, beats: s.beats, cta: s.cta, duration_sec: s.duration_sec });

export function validateBrief(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return [...t].length >= 3 && [...t].length <= BRIEF_MAX ? t : null;
}

export function validateInstruction(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return [...t].length >= 3 && [...t].length <= INSTRUCTION_MAX ? t : null;
}

/** Topics of today by niche, when there are none and none are being written (F-34). */
export async function ensureTopics(ctx: ContentCtx): Promise<StartResult | null> {
  const d = day(ctx);
  const [topics, pending] = await Promise.all([ctx.store.topicsForDay(ctx.userId, d), ctx.store.pendingJobs(ctx.userId)]);
  if (topics.length > 0 || pending.some((j) => j.kind === "topics")) return null;
  return await startJob(ctx, "topics", { day: d });
}

/** The «job_done» line (§7.5): what the assistant says when a background job has finished. */
/** The line for a finished background job (§7.5). Several wordings, picked by the job id, so the same words do not
 *  sound every time (smarter Efi, 05.12.2026). */
export function jobDoneLine(job: JobRow): string {
  const pick = (variants: string[]) => variants[Math.abs(job.id - 1) % variants.length]!;
  if (job.state === "failed") {
    return pick([
      "Не получилось дописать сценарий. Попробуй ещё раз чуть позже.",
      "Не получилось со сценарием, что-то сломалось. Давай попробуем ещё раз через минутку.",
      "Не получилось в этот раз. Попроси ещё раз чуть позже, я перепишу.",
    ]);
  }
  if (job.kind === "topics") {
    return pick([
      "Темы на сегодня готовы, к каждой есть сценарий.",
      "Три темы на сегодня уже ждут, и к каждой готов сценарий.",
      "Готово: темы на сегодня и сценарии к ним.",
    ]);
  }
  const t = typeof job.result?.title === "string" ? `«${job.result.title}»` : "";
  const title = t ? `${t} ` : "";
  if (job.kind === "revise") {
    return pick([
      `Поправила сценарий ${title}— посмотри.`,
      `Сценарий ${title}переписала, глянь.`,
      `Готово, сценарий ${title}теперь по-новому.`,
    ]);
  }
  return pick([
    `Сценарий ${title}готов.`,
    `Дописала сценарий ${title}— он готов.`,
    `Готов новый сценарий${t ? ` ${t}` : ""}.`,
  ]);
}

// --- Telegram (F-39, §13) ----------------------------------------------------------------------------

export function scriptText(s: ScriptBody): string {
  const beats = s.beats.map((b, i) => {
    const { show, say } = splitBeat(b);
    return `${i + 1}. ${b.label}: ${say || "—"}${show ? `\n   В кадре: ${show}` : ""}`;
  }).join("\n");
  return `${s.title}\n\nХук: ${s.hook}\n\n${beats}\n\nПризыв: ${s.cta}\n≈ ${s.duration_sec} сек`;
}

export type SendResult = { ok: true; sent: number } | { ok: false; code: "nothing_to_send" | "bot_blocked" | "telegram_failed" };

/** Sends scripts to the bloger's chat with the bot; ids empty = today's scripts. Ready ones become «sent». */
export async function sendScripts(ctx: ContentCtx, ids: number[]): Promise<SendResult> {
  if (ctx.profile.bot_blocked) return { ok: false, code: "bot_blocked" };
  const scripts = ids.length
    ? (await Promise.all(ids.slice(0, 10).map((id) => ctx.store.getScript(ctx.userId, id)))).filter((s): s is ScriptRow => s !== null)
    : await ctx.store.listScripts(ctx.userId, { day: day(ctx), limit: 10 });
  if (scripts.length === 0) return { ok: false, code: "nothing_to_send" };
  let sent = 0;
  for (const s of scripts) {
    try {
      await ctx.tg.sendMessage(ctx.profile.telegram_id, scriptText(s));
    } catch (e) {
      if (e instanceof TelegramError && e.isBlocked) {
        await ctx.store.patchProfile(ctx.userId, { bot_blocked: true });
        return { ok: false, code: "bot_blocked" };
      }
      console.error("sendScripts", e instanceof Error ? e.message : e);
      return sent ? { ok: true, sent } : { ok: false, code: "telegram_failed" };
    }
    sent++;
    if (s.status === "ready") await ctx.store.updateScript(ctx.userId, s.id, { status: "sent" });
  }
  return { ok: true, sent };
}

export function digestText(topics: Pick<TopicRow, "title">[]): string {
  const [t1, t2, t3] = topics.map((t) => t.title);
  return `Доброе утро. Три темы на сегодня: ${t1}; ${t2}; ${t3}. Разбора конкурентов сегодня не было.`;
}

// --- places (F-40, F-41) -------------------------------------------------------------------------

export interface LocationCard extends Pick<LocationRow, "id" | "name" | "note"> {
  photo_url: string | null;
  reason?: string;
}

export function validateLocationName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  return [...t].length >= 1 && [...t].length <= LOCATION_NAME_MAX ? t : null;
}

export type SaveLocationResult = { ok: true; location: LocationCard } | { ok: false; code: "no_frame" | "too_many" | "too_large" };

/** The only place a frame is kept (F-40): <user_id>/<id>.jpg in the private bucket, by explicit request. */
export async function saveLocation(ctx: ContentCtx, name: string, frame: Uint8Array | null | undefined): Promise<SaveLocationResult> {
  if (!frame) return { ok: false, code: "no_frame" };
  if (frame.length > PHOTO_MAX_BYTES) return { ok: false, code: "too_large" };
  const existing = await ctx.store.listLocations(ctx.userId);
  if (existing.length >= MAX_LOCATIONS) return { ok: false, code: "too_many" };
  const row = await ctx.store.addLocation(ctx.userId, name, null);
  const path = `${ctx.userId}/${row.id}.jpg`;
  await ctx.store.putLocationPhoto(path, frame);
  await ctx.store.setLocationPhoto(ctx.userId, row.id, path);
  const urls = await ctx.store.signLocationPhotos([path]);
  return { ok: true, location: { id: row.id, name: row.name, note: row.note, photo_url: urls[path] ?? null } };
}

export async function locationCards(ctx: ContentCtx, picks?: { id: number; reason: string }[]): Promise<LocationCard[]> {
  const rows = await ctx.store.listLocations(ctx.userId);
  const chosen = picks
    ? picks.slice(0, LOCATION_PICKS).map((p) => ({ row: rows.find((r) => r.id === p.id), reason: p.reason })).filter((x) => x.row)
    : rows.map((row) => ({ row, reason: undefined }));
  const urls = await ctx.store.signLocationPhotos(chosen.map((c) => c.row!.photo_path).filter((p): p is string => !!p));
  return chosen.map(({ row, reason }) => ({
    id: row!.id, name: row!.name, note: row!.note, photo_url: row!.photo_path ? urls[row!.photo_path] ?? null : null,
    ...(reason ? { reason } : {}),
  }));
}

/** A script checked out of storage for the teleprompter scene (F-42). */
export function shootData(s: ScriptRow) {
  return { script: { id: s.id, title: s.title, hook: s.hook, beats: s.beats, cta: s.cta, duration_sec: s.duration_sec, status: s.status } };
}

export { validateScript };
