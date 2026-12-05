// Limits and the monthly cap (SPEC §4.12, §10.4). Checked before every paid call, in this order:
// paused -> monthly cap -> the user's own daily limit.
import type { Store } from "./store.ts";
import type { Profile, Settings } from "./types.ts";

export type LimitCode = "paused" | "cap_reached" | "limit_voice" | "limit_text" | "limit_shoot";
/** "paid": only the pause and the monthly cap (a call already allowed by the user's own limit, e.g. tts).
 *  "shoot": reading aloud in the laptop studio, its own daily seconds. */
export type LimitKind = "text" | "voice" | "paid" | "shoot";

export type LimitCheck = { ok: true } | { ok: false; code: LimitCode; until?: string };

/** First day of the next month (UTC), as YYYY-MM-DD: when the cap resets. */
export function nextMonthStart(now: Date): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return d.toISOString().slice(0, 10);
}

export async function checkLimits(
  store: Store,
  profile: Pick<Profile, "id" | "timezone">,
  kind: LimitKind,
  now: Date = new Date(),
): Promise<LimitCheck> {
  // One round trip instead of three (SPEC N-1): the order of the decision stays paused -> cap -> own limit.
  const [settings, spent, used] = await Promise.all([
    store.getSettings(),
    store.monthSpendUsd(),
    kind === "voice"
      ? store.voiceSecondsToday(profile.id)
      : kind === "shoot"
      ? store.shootSecondsToday(profile.id)
      : kind === "text"
      ? store.textMessagesToday(profile.id, profile.timezone)
      : Promise.resolve(0),
  ]);
  return decideLimits(settings, spent, kind, used, now);
}

/** The decision of checkLimits from already fetched values (also used where they are fetched in one batch). */
export function decideLimits(settings: Settings, spent: number, kind: LimitKind, used: number, now: Date): LimitCheck {
  if (settings.paused) return { ok: false, code: "paused" };
  if (settings.monthly_cap_usd <= 0 || spent >= settings.monthly_cap_usd) {
    return { ok: false, code: "cap_reached", until: nextMonthStart(now) };
  }
  if (kind === "voice" && used >= settings.daily_voice_seconds) return { ok: false, code: "limit_voice" };
  if (kind === "text" && used >= settings.daily_text_messages) return { ok: false, code: "limit_text" };
  if (kind === "shoot" && used >= settings.daily_shoot_seconds) return { ok: false, code: "limit_shoot" };
  return { ok: true };
}

/** Seconds of voice left today (0 when over), for the `done` event. */
export async function voiceSecondsLeft(store: Store, userId: string): Promise<number> {
  const settings = await store.getSettings();
  const used = await store.voiceSecondsToday(userId);
  return Math.max(0, Math.round(settings.daily_voice_seconds - used));
}

/** Seconds of studio reading left today (0 when over), for the `done` event in the studio. */
export async function shootSecondsLeft(store: Store, userId: string): Promise<number> {
  const [settings, used] = await Promise.all([store.getSettings(), store.shootSecondsToday(userId)]);
  return Math.max(0, Math.round(settings.daily_shoot_seconds - used));
}
