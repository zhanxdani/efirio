// Limits and the monthly cap (SPEC §4.12, §10.4). Checked before every paid call, in this order:
// paused -> monthly cap -> the user's own daily limit.
import type { Store } from "./store.ts";
import type { Profile } from "./types.ts";

export type LimitCode = "paused" | "cap_reached" | "limit_voice" | "limit_text";
/** "paid": only the pause and the monthly cap (a call already allowed by the user's own limit, e.g. tts). */
export type LimitKind = "text" | "voice" | "paid";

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
  const settings = await store.getSettings();
  if (settings.paused) return { ok: false, code: "paused" };

  const spent = await store.monthSpendUsd();
  if (settings.monthly_cap_usd <= 0 || spent >= settings.monthly_cap_usd) {
    return { ok: false, code: "cap_reached", until: nextMonthStart(now) };
  }

  if (kind === "paid") return { ok: true };
  if (kind === "voice") {
    const used = await store.voiceSecondsToday(profile.id);
    if (used >= settings.daily_voice_seconds) return { ok: false, code: "limit_voice" };
  } else {
    const used = await store.textMessagesToday(profile.id, profile.timezone);
    if (used >= settings.daily_text_messages) return { ok: false, code: "limit_text" };
  }
  return { ok: true };
}

/** Seconds of voice left today (0 when over), for the `done` event. */
export async function voiceSecondsLeft(store: Store, userId: string): Promise<number> {
  const settings = await store.getSettings();
  const used = await store.voiceSecondsToday(userId);
  return Math.max(0, Math.round(settings.daily_voice_seconds - used));
}
