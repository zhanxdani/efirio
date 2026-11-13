// POST {} -> { public_id, secret, match_code, tg_link, expires_at } (SPEC §9.2).
import { fail, json, preflight } from "../_shared/cors.ts";
import { startDeviceLogin } from "../_shared/login.ts";
import { underRateLimit } from "../_shared/rate.ts";
import type { Store } from "../_shared/store.ts";

export interface AuthStartDeps {
  store: Store;
  botUsername: string;
  now: () => Date;
}

export async function handleAuthStart(req: Request, deps: AuthStartDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);
  if (!(await underRateLimit(deps.store, req, "auth-start"))) return fail("rate_limited", "too many requests", 429);
  const started = await startDeviceLogin(deps.store, {
    userAgent: req.headers.get("user-agent"),
    botUsername: deps.botUsername,
    now: deps.now(),
  });
  return json(started);
}
