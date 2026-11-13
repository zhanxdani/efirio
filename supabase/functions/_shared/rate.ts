// 10 requests per minute per IP on each auth-* function (SPEC §9.2).
import { clientIp } from "./auth.ts";
import type { Store } from "./store.ts";

export const AUTH_RATE_MAX = 10;

export async function underRateLimit(store: Store, req: Request, fn: string): Promise<boolean> {
  return await store.rateLimitHit(`${fn}:${clientIp(req)}`, AUTH_RATE_MAX, 60);
}
