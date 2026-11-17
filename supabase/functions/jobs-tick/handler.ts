// POST from pg_cron once a minute, header x-cron-secret (SPEC §9.6). One step per job and per blogger, < 60 s.
// 1. Jobs that got stuck (queued over a minute, running over three) are run again.
// 2. The morning digest by niche (F-50, stage 3): at digest_time, topics of the day are prepared first (a
//    `topics` job), the digest goes out on the next tick once they exist; once a day.
// 3. Cleanup: expired tts_queue and login_requests (§9.6.5).
// TODO(spec): the nightly research run (03:00) and the cap notifications (§9.6.2, §9.6.4) arrive in stages 4–5.
import { fail, json } from "../_shared/cors.ts";
import type { ScriptWriter } from "../_shared/content.ts";
import { digestText, QUEUED_STALE_MS, runJob, RUNNING_STALE_MS, startJob } from "../_shared/content-service.ts";
import type { ContentCtx } from "../_shared/content-service.ts";
import { localDay } from "../_shared/ration.ts";
import type { Store } from "../_shared/store.ts";
import type { Tg } from "../_shared/telegram.ts";
import { TelegramError } from "../_shared/telegram.ts";
import { timingSafeEqual } from "../_shared/auth.ts";

export const STUCK_PER_TICK = 5;
/** The digest goes out within this window after digest_time; later that day it is skipped (no «Доброе утро» at night). */
export const DIGEST_WINDOW_MIN = 120;

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export interface TickDeps {
  store: Store;
  writer: ScriptWriter;
  tg: Tg;
  cronSecret: string;
  appUrl: string;
  now: () => Date;
  background: (p: Promise<unknown>) => void;
  /** Housekeeping the Store does not cover (SQL deletes); optional in tests. */
  cleanup?: () => Promise<void>;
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
  const report = { rerun: 0, digests: 0, topics_started: 0 };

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
    const topics = await deps.store.topicsForDay(c.id, today);
    if (topics.length >= 3) {
      try {
        await deps.tg.sendMessage(c.telegram_id, digestText(topics), {
          inline_keyboard: [[{ text: "Открыть", url: deps.appUrl }]],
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

  // 3. cleanup
  await deps.cleanup?.().catch((e) => console.error("cleanup", e instanceof Error ? e.message : e));
  return json(report);
}
