// POST { init_data } -> { session } for the Telegram Mini App (SPEC §9.2, F-4a): no codes, Telegram's signature is
// the proof. The rule of access is the same as for the other logins: a profile that is not blocked.
import { fail, json, preflight } from "../_shared/cors.ts";
import { completeLogin, LoginError } from "../_shared/login.ts";
import { underRateLimit } from "../_shared/rate.ts";
import type { AuthService, Store } from "../_shared/store.ts";
import { INIT_DATA_MAX, verifyInitData } from "../_shared/webapp.ts";

export interface AuthTelegramDeps {
  store: Store;
  auth: AuthService;
  ownerIds: Set<number>;
  botToken: string;
  now: () => Date;
}

export async function handleAuthTelegram(req: Request, deps: AuthTelegramDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);
  if (!(await underRateLimit(deps.store, req, "auth-telegram"))) return fail("rate_limited", "too many requests", 429);

  let body: { init_data?: unknown } | null;
  try {
    body = await req.json();
  } catch {
    return fail("bad_request", "body must be JSON");
  }
  if (typeof body !== "object" || body === null) return fail("bad_request", "body must be a JSON object");
  if (typeof body.init_data !== "string" || body.init_data.length === 0 || body.init_data.length > INIT_DATA_MAX) {
    return fail("bad_request", "init_data is required");
  }
  const check = await verifyInitData(body.init_data, deps.botToken, deps.now());
  if (!check.ok) {
    return check.reason === "expired"
      ? fail("init_data_expired", "the Mini App data is too old: reopen the app", 401)
      : fail("invalid_init_data", "the Mini App data is not signed by Telegram for this bot", 401);
  }
  try {
    return json({ session: await completeLogin(deps.store, deps.auth, check.telegramId, deps.ownerIds) });
  } catch (e) {
    if (e instanceof LoginError) return fail(e.code, e.message, 403);
    throw e;
  }
}
