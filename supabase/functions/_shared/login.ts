// Login by the bot (SPEC §4.1 F-3, F-4; §9.2): device requests confirmed by a code, one-time links.
// All state transitions are compare-and-set, so a request fires once.
import { isOwnerInIds, randomHex, randomId, randomMatchCode, sha256Hex, timingSafeEqual } from "./auth.ts";
import type { AuthService, Store } from "./store.ts";
import type { LoginRequest, Session } from "./types.ts";

export const DEVICE_TTL_MS = 5 * 60 * 1000;
export const LINK_TTL_MS = 10 * 60 * 1000;

export class LoginError extends Error {
  constructor(public code: "no_profile" | "blocked" | "invalid_token" | "not_found", message: string) {
    super(message);
  }
}

function isExpired(r: LoginRequest, now: Date): boolean {
  return new Date(r.expires_at).getTime() <= now.getTime();
}

export interface DeviceStart {
  public_id: string;
  secret: string;
  match_code: string;
  tg_link: string;
  expires_at: string;
}

/** auth-start: the page shows match_code, a QR and the tg_link button; `secret` stays in the page's memory. */
export async function startDeviceLogin(
  store: Store,
  opts: { userAgent: string | null; botUsername: string; now: Date },
): Promise<DeviceStart> {
  const publicId = randomId(16);
  const secret = randomHex(32);
  const matchCode = randomMatchCode();
  const expiresAt = new Date(opts.now.getTime() + DEVICE_TTL_MS).toISOString();
  await store.createLoginRequest({
    kind: "device",
    public_id: publicId,
    secret_hash: await sha256Hex(secret),
    match_code: matchCode,
    user_agent: opts.userAgent ? opts.userAgent.slice(0, 300) : null,
    telegram_id: null,
    expires_at: expiresAt,
  });
  return {
    public_id: publicId,
    secret,
    match_code: matchCode,
    tg_link: `https://t.me/${opts.botUsername}?start=login_${publicId}`,
    expires_at: expiresAt,
  };
}

/** Signs in as the Telegram user once the profile is known and active. */
export async function completeLogin(store: Store, auth: AuthService, telegramId: number, ownerIds: Set<number>): Promise<Session> {
  const profile = await store.getProfileByTelegramId(telegramId);
  if (!profile) throw new LoginError("no_profile", "no profile for this Telegram user");
  if (profile.status === "blocked") throw new LoginError("blocked", "user is blocked");
  const owner = isOwnerInIds(ownerIds, telegramId);
  await store.patchProfile(profile.id, {
    last_seen_at: new Date().toISOString(),
    ...(owner !== profile.is_owner ? { is_owner: owner } : {}),
  });
  return await auth.signIn(telegramId);
}

export type PollResult =
  | { status: "pending" | "denied" | "expired" }
  | { status: "approved"; session: Session };

/** auth-poll: the page proves it started the request by knowing the secret. */
export async function pollDeviceLogin(
  store: Store,
  auth: AuthService,
  ownerIds: Set<number>,
  input: { publicId: string; secret: string; now: Date },
): Promise<PollResult> {
  const req = await store.findLoginByPublicId(input.publicId);
  if (!req || req.kind !== "device") throw new LoginError("not_found", "unknown login request");
  if (!timingSafeEqual(await sha256Hex(input.secret), req.secret_hash)) throw new LoginError("not_found", "unknown login request");

  if ((req.status === "pending" || req.status === "approved") && isExpired(req, input.now)) {
    await store.transitionLogin(req.id, req.status, "expired");
    return { status: "expired" };
  }
  switch (req.status) {
    case "pending":
      return { status: "pending" };
    case "denied":
      return { status: "denied" };
    case "approved": {
      if (req.telegram_id === null) return { status: "pending" };
      // One session per request: whoever wins the compare-and-set gets it.
      if (!(await store.transitionLogin(req.id, "approved", "used"))) return { status: "expired" };
      return { status: "approved", session: await completeLogin(store, auth, req.telegram_id, ownerIds) };
    }
    default:
      return { status: "expired" };
  }
}

/** The bot's /login and welcome button: a one-time link, token in the URL fragment (never sent to servers). */
export async function issueLoginLink(store: Store, telegramId: number, appUrl: string, now: Date): Promise<string> {
  const token = randomHex(32);
  await store.createLoginRequest({
    kind: "link",
    public_id: null,
    secret_hash: await sha256Hex(token),
    match_code: null,
    user_agent: null,
    telegram_id: telegramId,
    expires_at: new Date(now.getTime() + LINK_TTL_MS).toISOString(),
  });
  return `${appUrl.replace(/\/$/, "")}/auth#t=${token}`;
}

/** auth-exchange: token from the link -> session, once. */
export async function exchangeLinkToken(
  store: Store,
  auth: AuthService,
  ownerIds: Set<number>,
  input: { token: string; now: Date },
): Promise<Session> {
  const req = await store.findLoginBySecretHash(await sha256Hex(input.token));
  if (!req || req.kind !== "link" || req.telegram_id === null) throw new LoginError("invalid_token", "invalid or used token");
  if (isExpired(req, input.now)) {
    await store.transitionLogin(req.id, "pending", "expired");
    throw new LoginError("invalid_token", "token expired");
  }
  if (!(await store.transitionLogin(req.id, "pending", "used"))) throw new LoginError("invalid_token", "invalid or used token");
  return await completeLogin(store, auth, req.telegram_id, ownerIds);
}
