// POST from pg_cron once a minute, header x-cron-secret (SPEC §9.6). One step per job and per blogger, < 60 s.
// 1. Jobs that got stuck (queued over a minute, running over three) are run again.
// 2. The morning digest by niche (F-50, stage 3): at digest_time, topics of the day are prepared first (a
//    `topics` job), the digest goes out on the next tick once they exist; once a day.
// 3. Cleanup: expired tts_queue and login_requests (§9.6.5).
// 4. Research (stage 4, §9.6.2): one step for every unfinished run; at 03:00–05:00 local a nightly run for each
//    blogger with active competitors (once a day). The digest waits for today's run and then speaks about it.
// 5. Night summaries (smarter Efi, F-54a): at 03:00–05:00 local, one short summary of the previous local day per
//    blogger who talked (one Haiku call, at most 5 a tick, none while paused or over the cap, none for a day of hard
//    words). They are cleaned up after 7 days with the rest (index.ts).
// 6. Night topics (pocket Efi §8): at 05:00–06:00 local, topics of the day (with three stories and bank ideas) for
//    everyone seen in the last 3 days, notifications and the bot aside; the job event is silent in the app. A night
//    research run still going holds them until 05:50. A night whose writing fails is tried twice, not every minute.
//    Pause, cap and the daily script limit stay inside startJob;
//    the digest then finds the topics ready (or the job pending) and does not write its own.
// TODO(spec): the cap notifications (§9.6.4) arrive in stage 5.
import type { LlmClient } from "../_shared/claude.ts";
import { fail, json } from "../_shared/cors.ts";
import type { ScriptWriter } from "../_shared/content.ts";
import { digestText, localMidnightIso, QUEUED_STALE_MS, runJob, RUNNING_STALE_MS, startJob } from "../_shared/content-service.ts";
import { startRun, stepRun } from "../_shared/research-service.ts";
import type { ResearchDeps } from "../_shared/research-service.ts";
import type { Analyzer, Collector, UrlTranscriber } from "../_shared/research.ts";
import type { ContentCtx } from "../_shared/content-service.ts";
import { localDay } from "../_shared/ration.ts";
import type { Store } from "../_shared/store.ts";
import type { Tg } from "../_shared/telegram.ts";
import { TelegramError } from "../_shared/telegram.ts";
import { timingSafeEqual } from "../_shared/auth.ts";
import { capNote } from "../_shared/bot-texts.ts";
import { capLevel, recordLlmUsage } from "../_shared/usage.ts";
import { SUMMARIES_PER_TICK, SUMMARY_INPUT_MESSAGES, SUMMARY_TRIES, SUMMARY_TRIES_WINDOW_SEC, summarizeDay } from "../_shared/day-summary.ts";
import { detectCrisis } from "../_shared/safety.ts";
import type { MessageRow, Prices } from "../_shared/types.ts";

export const STUCK_PER_TICK = 5;
export const RUNS_PER_TICK = 10;
/** A run touched less than this ago has a step in progress (each step claims its run first). */
const RUN_STALE_MS = 45_000;
/** How long the digest waits for a night's run that has not ended (a batch can take up to 24 h). */
const RESEARCH_WAIT_MIN = 60;
/** The nightly run starts between 03:00 and 05:00 in the blogger's timezone (§9.6.3). */
export const NIGHT_FROM = "03:00";
export const NIGHT_TO = "05:00";
/** The digest goes out within this window after digest_time; later that day it is skipped (no «Доброе утро» at night). */
export const DIGEST_WINDOW_MIN = 120;
/** Night topics (step 6): the window, the last call while a night research run is still going, who counts as active. */
export const MORNING_FROM = "05:00";
export const MORNING_TO = "06:00";
export const MORNING_LAST_CALL = "05:50";
export const SEEN_DAYS = 3;
/** A night whose topics fail is tried this many times, not every minute of the window: each try is a paid call and
 *  one of the blogger's script jobs of the day. */
export const NIGHT_TOPIC_TRIES = 2;
/** The crisis check reads the whole day (not only what the summary reads). */
const SUMMARY_SCAN_MESSAGES = 1000;
/** A cap notification key lives longer than a month. */
const CAP_NOTE_WINDOW_SEC = 40 * 86_400;

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

const triesKey = (userId: string, day: string) => `summary:${userId}:${day}`;

/** One summary: the spend is recorded whatever the answer; a refusal, a cut or an error saves nothing. */
async function summarizeOne(
  deps: TickDeps & { llm: LlmClient; model: string },
  userId: string,
  day: string,
  messages: MessageRow[],
  prices: Prices,
): Promise<boolean> {
  try {
    const r = await summarizeDay(deps.llm, deps.model, messages);
    await recordLlmUsage(deps.store, userId, "llm_live", deps.model, r.usage, prices);
    if (!r.text) {
      console.warn("day summary: no text", userId, day);
      return false;
    }
    await deps.store.saveDaySummary(userId, day, r.text);
    // Spend the night's tries: a summary the blogger forgets before 05:00 is not written again.
    for (let i = 0; i < SUMMARY_TRIES; i++) if (!(await deps.store.rateLimitHit(triesKey(userId, day), SUMMARY_TRIES, SUMMARY_TRIES_WINDOW_SEC))) break;
    return true;
  } catch (e) {
    console.error("day summary", e instanceof Error ? e.message : e);
    return false;
  }
}

/** Step 5: the summaries of yesterday for bloggers whose night it is now. Returns how many were saved. */
async function nightSummaries(deps: TickDeps & { llm: LlmClient; model: string }, now: Date): Promise<number> {
  const [settings, spent] = await Promise.all([deps.store.getSettings(), deps.store.monthSpendUsd()]);
  if (settings.paused || settings.monthly_cap_usd <= 0 || spent >= settings.monthly_cap_usd) return 0;
  const calls: Promise<boolean>[] = [];
  for (const c of await deps.store.summaryCandidates(new Date(now.getTime() - 48 * 3600_000).toISOString())) {
    const local = localTime(now, c.timezone);
    if (local < NIGHT_FROM || local >= NIGHT_TO) continue;
    const toIso = localMidnightIso(now, c.timezone);
    const lastSecond = new Date(Date.parse(toIso) - 1000);
    const day = localDay(lastSecond, c.timezone);
    if (await deps.store.hasDaySummary(c.id, day)) continue;
    if (calls.length >= SUMMARIES_PER_TICK) break;
    // A few looks a night per blogger: yesterday does not change, an error or a refusal is not paid for every minute.
    if (!(await deps.store.rateLimitHit(triesKey(c.id, day), SUMMARY_TRIES, SUMMARY_TRIES_WINDOW_SEC))) continue;
    const all = await deps.store.messagesBetween(c.id, localMidnightIso(lastSecond, c.timezone), toIso, SUMMARY_SCAN_MESSAGES);
    const said = all.filter((m) => m.role === "user");
    if (!said.length) continue;
    if (said.some((m) => detectCrisis(m.text))) continue; // §5: privacy over memory, no summary of that day at all
    calls.push(summarizeOne(deps, c.id, day, all.slice(-SUMMARY_INPUT_MESSAGES), settings.prices));
  }
  return (await Promise.all(calls)).filter(Boolean).length;
}

/** Step 6: one `topics` job per blogger seen in SEEN_DAYS whose 05:00–06:00 it is and who has no topics today. */
async function nightTopics(deps: TickDeps, now: Date): Promise<number> {
  let started = 0;
  // The same query as the night summaries: active profiles by last_seen_at.
  for (const c of await deps.store.summaryCandidates(new Date(now.getTime() - SEEN_DAYS * 86_400_000).toISOString())) {
    const local = localTime(now, c.timezone);
    if (local < MORNING_FROM || local >= MORNING_TO) continue;
    const today = localDay(now, c.timezone);
    if ((await deps.store.topicsForDay(c.id, today)).length > 0) continue;
    if ((await deps.store.pendingJobs(c.id)).some((j) => j.kind === "topics")) continue;
    // topics jobs of this local day that left no topics have failed: after NIGHT_TOPIC_TRIES of them the night gives up
    if ((await deps.store.countJobsSince(c.id, localMidnightIso(now, c.timezone), ["topics"])) >= NIGHT_TOPIC_TRIES) continue;
    if (local < MORNING_LAST_CALL) {
      const runs = await deps.store.runsSince(c.id, localMidnightIso(now, c.timezone));
      if (runs.some((r) => !["done", "failed"].includes(r.state))) continue; // its topics are coming
    }
    const profile = await deps.store.getProfileById(c.id);
    if (!profile) continue;
    const ctx: ContentCtx = { store: deps.store, userId: c.id, profile, now, writer: deps.writer, tg: deps.tg, background: deps.background };
    if ((await startJob(ctx, "topics", { day: today, night: true })).ok) started++;
  }
  return started;
}

export interface TickDeps {
  store: Store;
  writer: ScriptWriter;
  tg: Tg;
  cronSecret: string;
  appUrl: string;
  now: () => Date;
  background: (p: Promise<unknown>) => void;
  /** OWNER_TELEGRAM_IDS: the cap notifications (F-58). */
  ownerIds?: number[];
  /** Housekeeping the Store does not cover (SQL deletes); optional in tests. */
  cleanup?: () => Promise<void>;
  /** Competitor research (stage 4). */
  research?: { collector: Collector; transcriber: UrlTranscriber; analyzer: Analyzer; ownerIds: number[] };
  /** Night summaries (F-54a): the conversation model. Without it the step is skipped. */
  llm?: LlmClient;
  model?: string;
}

/** «Доброе утро. Ночью разобрала N роликов…» (§13 `digest`). */
export function digestResearchText(n: number, topics: { title: string }[]): string {
  const [t1, t2, t3] = topics.map((t) => t.title);
  return `Доброе утро. Ночью разобрала ${n} роликов. Залетают три темы: ${t1}; ${t2}; ${t3}. Сценарии готовы.`;
}

/** HH:MM of `now` in the timezone. */
export function localTime(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
}

export async function handleTick(req: Request, deps: TickDeps): Promise<Response> {
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);
  const secret = req.headers.get("x-cron-secret") ?? "";
  if (!deps.cronSecret || !timingSafeEqual(secret, deps.cronSecret)) return fail("unauthorized", "bad cron secret", 401);

  const now = deps.now();
  const report = {
    rerun: 0, digests: 0, topics_started: 0, night_topics: 0, research_steps: 0, research_started: 0, cap_notes: 0, summaries: 0,
  };

  // 0. the monthly cap: the owner hears at 50, 80 and 100 % once a month (F-58). rate_limit_hit serves as a
  //    once-only flag; the key carries the cap, so a raised cap notifies again when it is reached.
  if (deps.ownerIds?.length) {
    const [settings, spent] = await Promise.all([deps.store.getSettings(), deps.store.monthSpendUsd()]);
    const level = capLevel(spent, settings.monthly_cap_usd);
    const key = `cap:${now.toISOString().slice(0, 7)}:${settings.monthly_cap_usd}:${level}`;
    if (level > 0 && (await deps.store.rateLimitHit(key, 1, CAP_NOTE_WINDOW_SEC))) {
      const text = capNote(level as 50 | 80 | 100, spent, settings.monthly_cap_usd, now);
      for (const id of deps.ownerIds) {
        await deps.tg.sendMessage(id, text).catch((e) => console.error("cap note", e instanceof Error ? e.message : e));
      }
      report.cap_notes++;
    }
  }
  const rdeps: ResearchDeps | null = deps.research
    ? { ...deps.research, store: deps.store, writer: deps.writer, tg: deps.tg, now: deps.now, background: deps.background }
    : null;

  // 4. research: advance every open run by one step, start tonight's runs
  if (rdeps) {
    for (const run of await deps.store.openRuns(RUNS_PER_TICK, new Date(now.getTime() - RUN_STALE_MS).toISOString())) {
      deps.background(stepRun(rdeps, run.id));
      report.research_steps++;
    }
    for (const c of await deps.store.researchCandidates()) {
      const local = localTime(now, c.timezone);
      if (local < NIGHT_FROM || local >= NIGHT_TO) continue;
      if ((await deps.store.runsSince(c.id, localMidnightIso(now, c.timezone))).length) continue;
      const r = await startRun(rdeps, c.id, "nightly");
      if (r.ok) report.research_started++;
    }
  }

  // 1. stuck jobs
  const stuck = await deps.store.stuckJobs(
    new Date(now.getTime() - QUEUED_STALE_MS).toISOString(),
    new Date(now.getTime() - RUNNING_STALE_MS).toISOString(),
    STUCK_PER_TICK,
  );
  for (const j of stuck) {
    deps.background(runJob({ store: deps.store, writer: deps.writer, now: deps.now }, j.id));
    report.rerun++;
  }

  // 6. night topics, before the digest (so the digest does not start its own job)
  report.night_topics = await nightTopics(deps, now).catch((e) => {
    console.error("night topics", e instanceof Error ? e.message : e);
    return 0;
  });

  // 2. the morning digest by niche
  for (const c of await deps.store.digestCandidates()) {
    const today = localDay(now, c.timezone);
    if (c.digest_sent_on === today) continue;
    const local = localTime(now, c.timezone);
    const at = c.digest_time.slice(0, 5);
    if (local < at) continue;
    if (minutes(local) - minutes(at) > DIGEST_WINDOW_MIN) {
      await deps.store.markDigestSent(c.id, today); // too late for a morning digest: skip today, no retries
      continue;
    }
    // Today's research run is still going: wait for it up to an hour, then the digest goes by niche (F-51) and
    // the research topics show up in the app when the run ends.
    const runs = await deps.store.runsSince(c.id, localMidnightIso(now, c.timezone));
    const open = runs.some((r) => !["done", "failed"].includes(r.state));
    if (open && minutes(local) - minutes(at) < RESEARCH_WAIT_MIN) continue;
    const all = await deps.store.topicsForDay(c.id, today);
    const research = all.filter((t) => t.source === "research");
    const topics = research.length >= 3 ? research : all;
    if (topics.length >= 3) {
      const done = runs.filter((r) => r.state === "done" && !r.stats?.fallback).at(-1);
      const text = research.length >= 3 ? digestResearchText(done?.stats?.collected ?? done?.video_ids.length ?? 0, research) : digestText(topics);
      try {
        await deps.tg.sendMessage(c.telegram_id, text, {
          // F-4b: the Mini App inside Telegram, and the plain link for a laptop browser
          inline_keyboard: [[{ text: "Открыть", web_app: { url: deps.appUrl } }, { text: "В браузере", url: deps.appUrl }]],
        });
      } catch (e) {
        if (e instanceof TelegramError && e.isBlocked) await deps.store.patchProfile(c.id, { bot_blocked: true });
        else {
          console.error("digest", e instanceof Error ? e.message : e);
          continue; // try again next minute
        }
      }
      await deps.store.markDigestSent(c.id, today);
      report.digests++;
      continue;
    }
    const pending = await deps.store.pendingJobs(c.id);
    if (pending.some((j) => j.kind === "topics")) continue;
    const profile = await deps.store.getProfileById(c.id);
    if (!profile) continue;
    const ctx: ContentCtx = { store: deps.store, userId: c.id, profile, now, writer: deps.writer, tg: deps.tg, background: deps.background };
    const r = await startJob(ctx, "topics", { day: today, digest: true });
    if (r.ok) report.topics_started++;
    else await deps.store.markDigestSent(c.id, today); // no topics today (limit or cap): no digest, no retries
  }

  // 5. night summaries
  if (deps.llm && deps.model) {
    // its own failure (a missing table, a store error) must not stop the cleanup below
    report.summaries = await nightSummaries({ ...deps, llm: deps.llm, model: deps.model }, now).catch((e) => {
      console.error("night summaries", e instanceof Error ? e.message : e);
      return 0;
    });
  }

  // 3. cleanup
  await deps.cleanup?.().catch((e) => console.error("cleanup", e instanceof Error ? e.message : e));
  return json(report);
}
