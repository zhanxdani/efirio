// Telegram Mini App data (F-4a): Telegram hands the page a query string signed with the bot token; the server checks
// the signature before it trusts who opened the app. Rule («Validating data received via the Mini App», Bot API 10.1):
// data-check-string = all fields but `hash`, sorted, `key=value` joined by \n;
// secret = HMAC_SHA256(key "WebAppData", bot token); hash = hex(HMAC_SHA256(key secret, data-check-string)).
import { timingSafeEqual, toHex } from "./auth.ts";

/** How long the signed data is good for. The app logs in right when it opens, so an hour is plenty. */
export const WEBAPP_MAX_AGE_S = 3600;
/** A clock ahead of ours by more than this is not Telegram's. */
const FUTURE_SLACK_S = 300;
export const INIT_DATA_MAX = 4096;

export type InitDataCheck = { ok: true; telegramId: number } | { ok: false; reason: "invalid" | "expired" };

const enc = new TextEncoder();

async function hmac(key: BufferSource, msg: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}

const INVALID: InitDataCheck = { ok: false, reason: "invalid" };

/** Who opened the Mini App, if Telegram signed this string for our bot not long ago. */
export async function verifyInitData(initData: string, botToken: string, now: Date): Promise<InitDataCheck> {
  if (initData.length === 0 || initData.length > INIT_DATA_MAX) return INVALID;
  const fields = new Map<string, string>();
  for (const [k, v] of new URLSearchParams(initData)) {
    if (fields.has(k)) return INVALID; // a repeated field has no single meaning
    fields.set(k, v);
  }
  const hash = fields.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return INVALID;
  fields.delete("hash");

  const dcs = [...fields.keys()].sort().map((k) => `${k}=${fields.get(k)}`).join("\n");
  const secret = await hmac(enc.encode("WebAppData"), botToken);
  if (!timingSafeEqual(toHex(await hmac(secret, dcs)), hash)) return INVALID;

  const authDate = Number(fields.get("auth_date"));
  if (!Number.isSafeInteger(authDate) || authDate <= 0) return INVALID;
  const age = Math.floor(now.getTime() / 1000) - authDate;
  if (age < -FUTURE_SLACK_S) return INVALID;
  if (age > WEBAPP_MAX_AGE_S) return { ok: false, reason: "expired" };

  let user: unknown;
  try {
    user = JSON.parse(fields.get("user") ?? "");
  } catch {
    return INVALID;
  }
  if (typeof user !== "object" || user === null) return INVALID;
  const { id, is_bot } = user as { id?: unknown; is_bot?: unknown };
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0 || is_bot === true) return INVALID;
  return { ok: true, telegramId: id };
}
