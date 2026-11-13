// POST { token } -> { session } for the one-time link from the bot (SPEC §9.2, F-4).
import { fail, json, preflight } from "../_shared/cors.ts";
import { exchangeLinkToken, LoginError } from "../_shared/login.ts";
import { underRateLimit } from "../_shared/rate.ts";
import type { AuthService, Store } from "../_shared/store.ts";

export interface AuthExchangeDeps {
  store: Store;
  auth: AuthService;
  ownerIds: Set<number>;
  now: () => Date;
}

export async function handleAuthExchange(req: Request, deps: AuthExchangeDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);
  if (!(await underRateLimit(deps.store, req, "auth-exchange"))) return fail("rate_limited", "too many requests", 429);

  let body: { token?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("bad_request", "body must be JSON");
  }
  if (typeof body.token !== "string" || body.token.length < 16 || body.token.length > 128) {
    return fail("bad_request", "token is required");
  }
  try {
    const session = await exchangeLinkToken(deps.store, deps.auth, deps.ownerIds, { token: body.token, now: deps.now() });
    return json({ session });
  } catch (e) {
    if (e instanceof LoginError) return fail(e.code, e.message, e.code === "invalid_token" ? 401 : 403);
    throw e;
  }
}
