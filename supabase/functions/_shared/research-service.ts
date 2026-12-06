// The research state machine (SPEC §9.6.2): one step per call, every call well under 60 s (N-11).
//   queued → collecting: the collector starts (Apify), its run id is kept.
//   collecting → transcribing: the reels are stored (new ones marked), closed and missing accounts flagged,
//     strong reels chosen (§10.6).
//   transcribing → analyzing: up to 5 transcripts a call; then one Message Batches request (analysis + three
//     scripts, structured answer).
//   analyzing → done: three topics with their evidence reels and scripts for the blogger's day.
//   Any failure → failed with the text; the owner is told; the blogger gets topics by niche (F-51).
import type { ScriptWriter } from "./content.ts";
import { day as contentDay, ideaIdFor, localMidnightIso, saveDayExtras, startJob, TOPIC_COLORS, writerProfile } from "./content-service.ts";
import { IDEAS_IN_PROMPT } from "./ideas.ts";
import type { ContentCtx } from "./content-service.ts";
import { decideLimits } from "./limits.ts";
import type { LimitCode } from "./limits.ts";
import { localDay } from "./ration.ts";
import {
  ANALYSIS_MODEL,
  apifyDate,
  FIRST_DAYS,
  FIRST_TOTAL,
  NIGHTLY_MAX,
  perAccount,
  ResearchError,
  STRONG_FIRST,
  STRONG_NIGHTLY,
  strongReels,
  TRANSCRIBE_PER_TICK,
} from "./research.ts";
import type { Analyzer, Collector, ReelItem, UrlTranscriber } from "./research.ts";
import type { Store } from "./store.ts";
import type { Tg } from "./telegram.ts";
import type { NewVideo, Profile, ResearchKind, ResearchRun, ResearchStats, VideoRow } from "./types.ts";
import { llmCostUsd, sttCostUsd } from "./usage.ts";

export const USERNAME = /^[a-z0-9._]{1,30}$/;
export const MAX_COMPETITORS = 10;

export interface ResearchDeps {
  store: Store;
  collector: Collector;
  transcriber: UrlTranscriber;
  analyzer: Analyzer;
  writer: ScriptWriter;
  tg: Tg;
  /** OWNER_TELEGRAM_IDS: told when a run fails (F-51). */
  ownerIds: number[];
  now: () => Date;
  background: (p: Promise<unknown>) => void;
}

/** «@Aidana.Vlog», «aidana.vlog», an instagram.com link → «aidana.vlog»; null when it cannot be a username. */
export function normalizeUsername(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let t = raw.trim().toLowerCase();
  const m = /instagram\.com\/([^/?#]+)/.exec(t);
  if (m) t = m[1]!;
  t = t.replace(/^@/, "");
  return USERNAME.test(t) ? t : null;
}

// --- starting a run -----------------------------------------------------------------------------------

export type StartRunResult = { ok: true; run: ResearchRun } | { ok: false; code: LimitCode | "no_competitors" | "running" | "daily_limit" };

/** F-45a: a blogger starts one run a local day (the first or a manual one); the nightly run and the owner are not counted. */
export const MANUAL_RUNS_PER_DAY = 1;

/**
 * The checks before a run (F-44, F-45a, F-58) and the run row in `queued`. jobs-tick steps a queued run within a
 * minute; startRun also steps it at once. `force` (the owner's /research, F-60) skips the daily limit.
 */
export async function queueRun(
  store: Store, userId: string, kind: ResearchKind, now: Date, opts: { force?: boolean } = {},
): Promise<StartRunResult> {
  const [competitors, latest, settings, spent] = await Promise.all([
    store.listCompetitors(userId),
    store.latestRun(userId),
    store.getSettings(),
    store.monthSpendUsd(),
  ]);
  if (!competitors.some((c) => c.status === "active")) return { ok: false, code: "no_competitors" };
  if (latest && !["done", "failed"].includes(latest.state)) return { ok: false, code: "running" };
  if (kind !== "nightly" && !opts.force) {
    const profile = await store.getProfileById(userId);
    if (profile && !profile.is_owner) {
      // A failed run does not count: the failure is ours, the blogger may try again.
      const today = await store.runsSince(userId, localMidnightIso(now, profile.timezone));
      if (today.filter((r) => r.kind !== "nightly" && r.state !== "failed").length >= MANUAL_RUNS_PER_DAY) return { ok: false, code: "daily_limit" };
    }
  }
  // F-58: no research at the cap or on /pause_all.
  const limit = decideLimits(settings, spent, "paid", 0, now);
  if (!limit.ok) return { ok: false, code: limit.code };
  return { ok: true, run: await store.createRun(userId, kind) };
}

export async function startRun(deps: ResearchDeps, userId: string, kind: ResearchKind): Promise<StartRunResult> {
  const r = await queueRun(deps.store, userId, kind, deps.now());
  if (r.ok) deps.background(stepRun(deps, r.run.id).catch((e) => console.error("stepRun", e instanceof Error ? e.message : e)));
  return r;
}

// --- one step -------------------------------------------------------------------------------------------

const toVideo = (r: ReelItem): NewVideo => ({
  platform: "instagram", external_id: r.external_id, username: r.username, url: r.url, caption: r.caption, posted_at: r.posted_at,
  duration_sec: r.duration_sec, views: r.views, likes: r.likes, comments: r.comments,
});

async function touch(deps: ResearchDeps, run: ResearchRun) {
  await deps.store.advanceRun(run.id, run.state, {});
}

async function ownerNote(deps: ResearchDeps, profile: Profile | null, reason: string) {
  const who = profile ? (profile.tg_username ? `@${profile.tg_username}` : profile.first_name ?? profile.id) : "?";
  for (const id of deps.ownerIds) {
    await deps.tg.sendMessage(id, `Разбор конкурентов не удался (${who}): ${reason}. Темы на сегодня — по нише.`).catch(() => {});
  }
}

/** F-51: a failed run does not spoil the morning — topics by niche, and the owner hears about it. */
export async function failRun(deps: ResearchDeps, run: ResearchRun, reason: string): Promise<void> {
  if (!(await deps.store.advanceRun(run.id, run.state, { state: "failed", error: reason.slice(0, 500), finished_at: deps.now().toISOString() }))) return;
  const profile = await deps.store.getProfileById(run.user_id);
  await ownerNote(deps, profile, reason);
  if (profile) await nicheFallback(deps, profile);
}

async function nicheFallback(deps: ResearchDeps, profile: Profile) {
  const ctx: ContentCtx = { store: deps.store, userId: profile.id, profile, now: deps.now(), writer: deps.writer, tg: deps.tg, background: deps.background };
  const d = contentDay(ctx);
  const [topics, pending] = await Promise.all([deps.store.topicsForDay(profile.id, d), deps.store.pendingJobs(profile.id)]);
  if (topics.length === 0 && !pending.some((j) => j.kind === "topics")) await startJob(ctx, "topics", { day: d, fallback: true });
}

/** Advances a run by one step. Errors of the services fail the run (F-51); other errors propagate. */
export async function stepRun(deps: ResearchDeps, runId: number): Promise<void> {
  const run = await deps.store.getRun(runId);
  if (!run || run.state === "done" || run.state === "failed") return;
  // One step at a time: the background step of startRun and the cron tick must not both start Apify or transcribe.
  if (!(await deps.store.claimRun(run.id, run.state, run.updated_at))) return;
  try {
    if (run.state === "queued") return await stepQueued(deps, run);
    if (run.state === "collecting") return await stepCollecting(deps, run);
    if (run.state === "transcribing") return await stepTranscribing(deps, run);
    if (run.state === "analyzing") return await stepAnalyzing(deps, run);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("research step failed", run.id, run.state, message);
    await failRun(deps, run, `${run.state}: ${message}`);
  }
}

async function stepQueued(deps: ResearchDeps, run: ResearchRun) {
  const competitors = (await deps.store.listCompetitors(run.user_id)).filter((c) => c.status === "active");
  if (competitors.length === 0) return await failRun(deps, run, "нет активных конкурентов");
  const [settings, spent] = await Promise.all([deps.store.getSettings(), deps.store.monthSpendUsd()]);
  const limit = decideLimits(settings, spent, "paid", 0, deps.now());
  if (!limit.ok) return await failRun(deps, run, limit.code === "paused" ? "платные функции на паузе" : "потолок расходов");
  const usernames = competitors.map((c) => c.username);
  const nightly = run.kind === "nightly";
  // Nightly: only reels newer than the last collection (F-46); first and manual: up to 60 days back (F-45).
  const last = competitors.map((c) => c.last_collected_at).filter((x): x is string => !!x).sort()[0] ?? null;
  const back = new Date(deps.now().getTime() - FIRST_DAYS * 86_400_000).toISOString();
  // last_collected_at comes from Postgres as `…+00:00`; the actor wants `…Z` (apifyDate).
  const newerThan = apifyDate(nightly && last ? last : back) ?? apifyDate(back);
  const { runId } = await deps.collector.start({
    usernames,
    perAccount: nightly ? Math.max(1, Math.ceil(NIGHTLY_MAX / usernames.length)) : perAccount(usernames.length, FIRST_TOTAL),
    newerThan,
  });
  await deps.store.advanceRun(run.id, "queued", { state: "collecting", apify_run_id: runId, stats: { usernames } });
}

async function stepCollecting(deps: ResearchDeps, run: ResearchRun) {
  const status = await deps.collector.status(run.apify_run_id!);
  if (status === "running") return await touch(deps, run);
  if (status === "failed") throw new ResearchError("сборщик не смог собрать ролики");
  const res = await deps.collector.result(run.apify_run_id!, run.stats?.usernames ?? []);
  const settings = await deps.store.getSettings();
  const price = typeof settings.prices.apify_per_1k_results === "number" ? settings.prices.apify_per_1k_results : 2.6;
  await deps.store.addUsage({ user_id: run.user_id, kind: "apify", units: { results: res.billed }, cost_usd: Math.round((res.billed / 1000) * price * 1e6) / 1e6 });

  const usernames = run.stats?.usernames ?? [];
  const collectedAt = deps.now().toISOString();
  for (const u of res.missing) await deps.store.setCompetitorStatus(run.user_id, u, "not_found");
  for (const u of res.private) await deps.store.setCompetitorStatus(run.user_id, u, "private");
  const gone = new Set([...res.missing, ...res.private]);
  for (const u of usernames.filter((x) => !gone.has(x))) await deps.store.setCompetitorStatus(run.user_id, u, "active", collectedAt);

  const nightly = run.kind === "nightly";
  let reels = res.reels.filter((r) => usernames.includes(r.username));
  if (nightly) reels = reels.slice(0, NIGHTLY_MAX);
  const { rows, newIds } = await deps.store.upsertVideos(reels.map(toVideo));
  const mediaUrl = new Map(reels.map((r) => [r.external_id, r.video_url]));

  // Strong reels by the median of each account over the last 60 days (§10.6).
  const since = new Date(deps.now().getTime() - FIRST_DAYS * 86_400_000).toISOString();
  const history = await deps.store.videosOf(usernames, since);
  const strong = strongReels(history);
  const pool = nightly ? rows.filter((v) => newIds.includes(v.id)) : history;
  const chosen = pool.filter((v) => strong.has(v.id)).sort((a, b) => (b.views ?? 0) - (a.views ?? 0))
    .slice(0, nightly ? STRONG_NIGHTLY : STRONG_FIRST);
  const byId = new Map(rows.map((v) => [v.id, v]));
  const pending = chosen.filter((v) => !v.transcript)
    .map((v) => ({ video_id: v.id, url: mediaUrl.get(byId.get(v.id)?.external_id ?? v.external_id) ?? null }))
    .filter((p): p is { video_id: number; url: string } => !!p.url);

  const stats: ResearchStats = {
    usernames, collected: rows.length, new: newIds.length, strong: chosen.length, transcribed: 0, pending,
    analysis_ids: chosen.map((v) => v.id), missing: res.missing, private: res.private,
  };
  if (chosen.length === 0) {
    // Nothing strong this time (a quiet night): no analysis, topics by niche, no alarm for the owner.
    await deps.store.advanceRun(run.id, "collecting", { state: "done", video_ids: rows.map((v) => v.id), stats: { ...stats, pending: [], fallback: true }, finished_at: collectedAt });
    const profile = await deps.store.getProfileById(run.user_id);
    if (profile) await nicheFallback(deps, profile);
    return;
  }
  await deps.store.advanceRun(run.id, "collecting", { state: "transcribing", video_ids: rows.map((v) => v.id), stats });
}

async function stepTranscribing(deps: ResearchDeps, run: ResearchRun) {
  const stats = run.stats ?? {};
  const pending = [...(stats.pending ?? [])];
  const now = pending.splice(0, TRANSCRIBE_PER_TICK);
  const settings = await deps.store.getSettings();
  let done = stats.transcribed ?? 0;
  if (now.length) {
    const videos = new Map((await deps.store.getVideos(now.map((p) => p.video_id))).map((v) => [v.id, v]));
    // In parallel, so a step stays well inside the lease (RUN_STALE_MS in jobs-tick).
    const results = await Promise.all(now.map(async (p) => {
      try {
        const t = await deps.transcriber.transcribeUrl(p.url, videos.get(p.video_id)?.duration_sec ?? null);
        await deps.store.setTranscript(p.video_id, t.text, t.lang);
        // Billed like any recognition, but not the blogger's own voice: units.research keeps it out of the limit.
        await deps.store.addUsage({ user_id: run.user_id, kind: "stt", units: { seconds: t.seconds, research: 1 }, cost_usd: sttCostUsd(settings.prices, t.seconds) });
        return true;
      } catch (e) {
        // One reel without a transcript is fine: it goes to the analysis with its caption and numbers.
        console.warn("transcript skipped", p.video_id, e instanceof Error ? e.message : e);
        return false;
      }
    }));
    done += results.filter(Boolean).length;
  }
  const next: ResearchStats = { ...stats, pending, transcribed: done };
  if (pending.length > 0) {
    await deps.store.advanceRun(run.id, "transcribing", { stats: next });
    return;
  }
  const profile = await deps.store.getProfileById(run.user_id);
  if (!profile) throw new ResearchError("нет профиля");
  const reels = await deps.store.getVideos(stats.analysis_ids ?? []);
  const ideas = await deps.store.unusedIdeas(run.user_id, IDEAS_IN_PROMPT);
  const { batchId } = await deps.analyzer.submit({
    profile: writerProfile(profile),
    day: localDay(deps.now(), profile.timezone),
    strong: reels.map((v) => ({ id: v.id, username: v.username, views: v.views, likes: v.likes, comments: v.comments, posted_at: v.posted_at, caption: v.caption, transcript: v.transcript })),
    total: run.video_ids.length,
    accounts: stats.usernames ?? [],
    ideas,
  });
  await deps.store.advanceRun(run.id, "transcribing", {
    state: "analyzing", batch_id: batchId, stats: { ...next, idea_ids: ideas.map((i) => i.id) },
  });
}

async function stepAnalyzing(deps: ResearchDeps, run: ResearchRun) {
  if ((await deps.analyzer.poll(run.batch_id!)) === "in_progress") return await touch(deps, run);
  const r = await deps.analyzer.result(run.batch_id!, run.stats?.analysis_ids ?? []);
  const settings = await deps.store.getSettings();
  const model = r.model in settings.prices ? r.model : ANALYSIS_MODEL;
  // Message Batches: half price (§10.5).
  const cost = llmCostUsd(settings.prices, model, r.usage, true);
  await deps.store.addUsage({
    user_id: run.user_id, kind: "llm_research",
    units: { in: r.usage.input_tokens, out: r.usage.output_tokens, cache_read: r.usage.cache_read_input_tokens ?? 0, batch: 1 },
    cost_usd: cost,
  });
  const profile = await deps.store.getProfileById(run.user_id);
  if (!profile) throw new ResearchError("нет профиля");
  const day = localDay(deps.now(), profile.timezone);
  const ideaIds = run.stats?.idea_ids ?? [];
  const topics = await deps.store.insertTopics(run.user_id, r.value.topics.map((t, i) => ({
    day, title: t.title, why: t.why, color: TOPIC_COLORS[i]!, source: "research" as const, evidence_video_ids: t.evidence,
    idea_id: ideaIdFor(t.idea, ideaIds),
  })));
  for (const [i, t] of topics.entries()) {
    await deps.store.insertScript(run.user_id, { ...r.value.topics[i]!.script, topic_id: t.id, day });
  }
  await saveDayExtras(deps.store, run.user_id, day, topics, r.value.stories);
  await deps.store.advanceRun(run.id, "analyzing", {
    state: "done", finished_at: deps.now().toISOString(), stats: { ...(run.stats ?? {}), pending: [] },
  });
}

// --- what the `research` scene shows (F-49) ------------------------------------------------------------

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
  /** The topic this reel is evidence for (colour group a/b/c), or null. */
  topic: "a" | "b" | "c" | null;
}

export interface ResearchView {
  competitors: { username: string; status: string }[];
  run: { state: ResearchRun["state"]; kind: ResearchKind; started_at: string; finished_at: string | null; error: string | null } | null;
  count: number;
  strong: number;
  bars: ResearchBar[];
  topics: { id: number; title: string; why: string; color: "a" | "b" | "c"; evidence: number[] }[];
}

export const BARS_MAX = 70;

export async function researchView(store: Store, userId: string, timezone: string, now: Date): Promise<ResearchView> {
  const day = localDay(now, timezone);
  const [competitors, run, topics] = await Promise.all([
    store.listCompetitors(userId), store.latestRun(userId), store.topicsForDay(userId, day),
  ]);
  const usernames = competitors.map((c) => c.username);
  const since = new Date(now.getTime() - FIRST_DAYS * 86_400_000).toISOString();
  const videos: VideoRow[] = usernames.length ? await store.videosOf(usernames, since) : [];
  const strong = strongReels(videos);
  const research = topics.filter((t) => t.source === "research");
  const topicOf = new Map<number, "a" | "b" | "c">();
  for (const t of research) for (const id of t.evidence_video_ids ?? []) if (!topicOf.has(id)) topicOf.set(id, t.color);
  const bars = videos.slice(-BARS_MAX).map((v) => ({
    id: v.id, username: v.username, views: v.views ?? 0, likes: v.likes, comments: v.comments, posted_at: v.posted_at, url: v.url,
    caption: v.caption ? v.caption.slice(0, 140) : null, strong: strong.has(v.id), topic: topicOf.get(v.id) ?? null,
  }));
  return {
    competitors: competitors.map((c) => ({ username: c.username, status: c.status })),
    run: run ? { state: run.state, kind: run.kind, started_at: run.started_at, finished_at: run.finished_at, error: run.error } : null,
    count: bars.length,
    strong: bars.filter((b) => b.strong).length,
    bars,
    topics: research.map((t) => ({ id: t.id, title: t.title, why: t.why, color: t.color, evidence: t.evidence_video_ids ?? [] })),
  };
}

export function researchNote(v: ResearchView): string {
  if (v.competitors.length === 0) return "Конкурентов нет. Предложи добавить до десяти аккаунтов Instagram.";
  const gone = v.competitors.filter((c) => c.status !== "active");
  const goneNote = gone.length ? ` Недоступны: ${gone.map((c) => `@${c.username} (${c.status === "private" ? "закрыт" : "не найден"})`).join(", ")} — скажи блогеру.` : "";
  if (v.run && !["done", "failed"].includes(v.run.state)) return `Разбор идёт (${v.run.state}). Роликов в базе: ${v.count}.${goneNote}`;
  if (v.topics.length === 0) return `Роликов в базе: ${v.count}, сильных: ${v.strong}. Тем по разбору сегодня нет.${goneNote}`;
  return `Разобрано роликов: ${v.count}, сильных: ${v.strong}. Темы: ${v.topics.map((t) => `«${t.title}»`).join(", ")}.${goneNote}`;
}
