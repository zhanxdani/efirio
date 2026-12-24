// Login helpers (SPEC §9.2): derived password, one-time secrets, match codes. Same scheme as Fit-Fresh:
// service address tg_<telegram_id>@users.invalid and password = HMAC(AUTH_PASSWORD_PEPPER, telegram_id).

const enc = new TextEncoder();
// TODO(spec): if Supabase Auth rejects the .invalid TLD, switch to a domain the project owns (same note as Fit-Fresh).
export const EMAIL_DOMAIN = "users.invalid";

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmac(key: Uint8Array, msg: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}

export async function sha256Hex(value: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(value))));
}

/** Password = hex(HMAC_SHA256(AUTH_PASSWORD_PEPPER, telegram_id)). Never leaves the server. */
export async function derivePassword(pepper: string, telegramId: number): Promise<string> {
  return toHex(await hmac(enc.encode(pepper), String(telegramId)));
}

export function emailFor(telegramId: number): string {
  return `tg_${telegramId}@${EMAIL_DOMAIN}`;
}

export function parseOwnerIds(raw: string | undefined): Set<number> {
  return new Set(
    (raw ?? "").split(",").map((s) => Number(s.trim())).filter((n) => Number.isSafeInteger(n) && n > 0),
  );
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function randomHex(bytes: number): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Random id of [a-z0-9], safe inside a t.me start parameter (A–Z a–z 0–9 _ -, up to 64). */
export function randomId(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join("");
}

function randomInt(max: number): number {
  const limit = Math.floor(0x100000000 / max) * max; // no modulo bias
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0]! >= limit);
  return buf[0]! % max;
}

/** Two digits shown on the login page (SPEC F-3). */
export function randomMatchCode(): string {
  return String(randomInt(100)).padStart(2, "0");
}

/** The correct code plus two different decoys, shuffled: the three buttons in the bot. */
export function codeChoices(correct: string): string[] {
  const set = new Set<string>([correct]);
  while (set.size < 3) set.add(randomMatchCode());
  const list = [...set];
  for (let i = list.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

/** Cloudflare's stand-in address for a Worker calling another zone: the Worker, not the caller. */
const CLOUDFLARE_WORKER_IP = "2a06:98c0:3600::103";

function looksLikeIp(v: string): boolean {
  return v.length <= 45 && /^[0-9a-f:.]+$/.test(v) && /[:.]/.test(v);
}

/** Private, loopback and link-local ranges plus Cloudflare's Worker address: a hop inside the platform, never a caller. */
function isProxyAddress(ip: string): boolean {
  return ip === CLOUDFLARE_WORKER_IP || ip === "::1" ||
    /^(10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    /^f[cd][0-9a-f]{2}:|^fe[89ab][0-9a-f]:/.test(ip);
}

/**
 * The caller's address for rate limits: the one the platform vouches for, never one the caller can write.
 * 1. cf-connecting-ip: set by the Supabase platform on every request (Cloudflare overwrites it).
 * 2. Otherwise (local stack, self-hosting) the hop of x-forwarded-for added by the nearest proxy that is not
 *    itself a proxy address. Proxies append on the right; the left of the list is whatever the caller sent,
 *    so the first hop is never used.
 * 3. Otherwise a constant: rate limits then share one bucket, which is the safe side.
 */
export function clientIp(req: Request): string {
  const cf = (req.headers.get("cf-connecting-ip") ?? "").trim().toLowerCase();
  if (looksLikeIp(cf) && !isProxyAddress(cf)) return cf;
  const hops = (req.headers.get("x-forwarded-for") ?? "").split(",").map((h) => h.trim().toLowerCase());
  while (hops.length > 1 && isProxyAddress(hops[hops.length - 1]!)) hops.pop();
  const nearest = hops[hops.length - 1]!;
  return looksLikeIp(nearest) ? nearest : "unknown";
}

/** "Chrome, macOS": the device label shown in the bot (SPEC F-3). */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return "неизвестное устройство";
  const browser = /Edg\//.test(ua) ? "Edge"
    : /OPR\/|Opera/.test(ua) ? "Opera"
    : /Firefox\//.test(ua) ? "Firefox"
    : /(Chrome|CriOS)\//.test(ua) ? "Chrome"
    : /Safari\//.test(ua) ? "Safari"
    : "браузер";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS"
    : /Android/.test(ua) ? "Android"
    : /Windows/.test(ua) ? "Windows"
    : /Mac OS X|Macintosh/.test(ua) ? "macOS"
    : /Linux/.test(ua) ? "Linux"
    : "";
  return os ? `${browser}, ${os}` : browser;
}

/** Алфавит новых кодов: без похожих I/1 и O/0 (SPEC F-1). 32 символа: делит 256, выбор равномерный. */
export const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Новые коды — 6 символов из INVITE_ALPHABET, старые — 8 из A–Z и 2–9. */
export function isInviteCode(v: string): boolean {
  return /^[A-HJ-NP-Z2-9]{6}$/.test(v) || /^[A-Z2-9]{8}$/.test(v);
}

export function newInviteCode(): string {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return [...b].map((x) => INVITE_ALPHABET[x % 32]).join("");
}

/** То, что человек ввёл руками: «k7m-p3q» → «K7MP3Q», если это может быть код (SPEC F-7a). */
export function normalizeTypedCode(text: string): string | null {
  const s = text.trim().toUpperCase().replace(/[\s-]/g, "");
  return s.length <= 8 && isInviteCode(s) ? s : null;
}

/** «K7MP3Q» → «K7M-P3Q»: так удобнее диктовать. */
export function prettyCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)}-${code.slice(3)}` : code;
}

export function isOwnerInIds(ids: Set<number>, telegramId: number): boolean {
  return ids.has(telegramId);
}
