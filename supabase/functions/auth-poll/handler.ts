// POST { public_id, secret } -> { status: pending|denied|expired } or { status: approved, session } (SPEC §9.2).
import { fail, json, preflight } from "../_shared/cors.ts";
import { LoginError, pollDeviceLogin } from "../_shared/login.ts";
import { underRateLimit } from "../_shared/rate.ts";
import type { AuthService, Store } from "../_shared/store.ts";

export interface AuthPollDeps {
  store: Store;
  auth: AuthService;
  ownerIds: Set<number>;
  now: () => Date;
}

export async function handleAuthPoll(req: Request, deps: AuthPollDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);
  if (!(await underRateLimit(deps.store, req, "auth-poll"))) return fail("rate_limited", "too many requests", 429);

  let body: { public_id?: unknown; secret?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("bad_request", "body must be JSON");
  }
  if (typeof body.public_id !== "string" || typeof body.secret !== "string" || body.public_id.length > 64 || body.secret.length > 128) {
    return fail("bad_request", "public_id and secret are required");
  }
  try {
    return json(await pollDeviceLogin(deps.store, deps.auth, deps.ownerIds, {
      publicId: body.public_id,
      secret: body.secret,
      now: deps.now(),
    }));
  } catch (e) {
    if (e instanceof LoginError) {
      return e.code === "not_found" ? fail("not_found", "unknown login request", 404) : fail(e.code, e.message, 403);
    }
    throw e;
  }
}
