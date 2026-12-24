// Whose address the login rate limit counts (SPEC §9.2): the one the platform vouches for, not the one the caller claims.
import { assertEquals } from "jsr:@std/assert@1";
import { handleAuthStart } from "../auth-start/handler.ts";
import { clientIp } from "./auth.ts";
import { AUTH_RATE_MAX, underRateLimit } from "./rate.ts";
import { MemoryStore } from "./testing.ts";

/** A request as the function sees it: `cf` is cf-connecting-ip, `xff` is x-forwarded-for. */
function req(headers: { cf?: string; xff?: string }): Request {
  const h = new Headers({ "content-type": "application/json" });
  if (headers.cf !== undefined) h.set("cf-connecting-ip", headers.cf);
  if (headers.xff !== undefined) h.set("x-forwarded-for", headers.xff);
  return new Request("https://x/", { method: "POST", headers: h, body: "{}" });
}

/**
 * What reaches the function when a caller at `real` sends its own `X-Forwarded-For: claimed`:
 * the edge appends the address it saw and puts the same address in cf-connecting-ip.
 */
const spoofed = (claimed: string, real: string) => req({ cf: real, xff: `${claimed}, ${real}` });

Deno.test("a caller who rotates the first hop of x-forwarded-for is still one client", async () => {
  const store = new MemoryStore();
  const results: boolean[] = [];
  for (let i = 0; i < 30; i++) results.push(await underRateLimit(store, spoofed(`198.51.100.${i}`, "203.0.113.7"), "auth-poll"));
  assertEquals(results.filter(Boolean).length, AUTH_RATE_MAX);
  assertEquals(results.slice(AUTH_RATE_MAX).some(Boolean), false);
});

Deno.test("sending someone else's address as the first hop does not spend their limit", async () => {
  const store = new MemoryStore();
  const victim = "203.0.113.50";
  for (let i = 0; i < 30; i++) await underRateLimit(store, spoofed(victim, "203.0.113.7"), "auth-start");
  assertEquals(await underRateLimit(store, req({ cf: victim, xff: victim }), "auth-start"), true);
});

Deno.test("different trusted addresses are counted apart, whatever they claim", async () => {
  const store = new MemoryStore();
  for (let i = 0; i < AUTH_RATE_MAX; i++) await underRateLimit(store, spoofed("198.51.100.1", "203.0.113.7"), "auth-exchange");
  assertEquals(await underRateLimit(store, spoofed("198.51.100.1", "203.0.113.7"), "auth-exchange"), false);
  assertEquals(await underRateLimit(store, spoofed("198.51.100.1", "203.0.113.8"), "auth-exchange"), true);
});

Deno.test("auth-start: 30 requests with 30 different first hops from one address — 10 pass, 20 get 429", async () => {
  const store = new MemoryStore();
  const deps = { store, botUsername: "lefiriabot", now: () => new Date("2026-12-24T10:00:00Z") };
  const statuses: number[] = [];
  for (let i = 0; i < 30; i++) statuses.push((await handleAuthStart(spoofed(`198.51.100.${i}`, "203.0.113.7"), deps)).status);
  assertEquals(statuses.filter((s) => s === 200).length, AUTH_RATE_MAX);
  assertEquals(statuses.filter((s) => s === 429).length, 30 - AUTH_RATE_MAX);
});

Deno.test("clientIp: cf-connecting-ip wins over anything in x-forwarded-for", () => {
  assertEquals(clientIp(req({ cf: "203.0.113.7", xff: "198.51.100.1, 203.0.113.7" })), "203.0.113.7");
  assertEquals(clientIp(req({ cf: "203.0.113.7" })), "203.0.113.7");
  assertEquals(clientIp(req({ cf: "2001:DB8::1", xff: "198.51.100.1" })), "2001:db8::1");
});

Deno.test("clientIp without cf-connecting-ip: the hop the nearest proxy added, not the one the caller wrote", () => {
  assertEquals(clientIp(req({ xff: "1.2.3.4" })), "1.2.3.4");
  assertEquals(clientIp(req({ xff: "198.51.100.1, 203.0.113.7" })), "203.0.113.7");
  assertEquals(clientIp(req({ xff: "198.51.100.1,198.51.100.2 ,  203.0.113.7 " })), "203.0.113.7");
});

Deno.test("clientIp: addresses of proxies are not clients", () => {
  // Cloudflare's address for a Worker calling another zone: every caller would share it.
  assertEquals(clientIp(req({ cf: "2a06:98c0:3600::103", xff: "198.51.100.1, 203.0.113.7" })), "203.0.113.7");
  assertEquals(clientIp(req({ xff: "198.51.100.1, 203.0.113.7, 2a06:98c0:3600::103" })), "203.0.113.7");
  // Internal hops after the edge: private, loopback and link-local ranges.
  for (const inner of ["10.0.3.4", "172.16.0.9", "172.31.255.1", "192.168.1.1", "127.0.0.1", "169.254.1.1", "::1", "fd12:3456::1", "fe80::1"]) {
    assertEquals(clientIp(req({ xff: `198.51.100.1, 203.0.113.7, ${inner}` })), "203.0.113.7", inner);
    assertEquals(clientIp(req({ cf: inner, xff: "198.51.100.1, 203.0.113.7" })), "203.0.113.7", inner);
  }
  // 172.32.x.x and 11.x.x.x are public.
  assertEquals(clientIp(req({ xff: "198.51.100.1, 172.32.0.1" })), "172.32.0.1");
  assertEquals(clientIp(req({ xff: "198.51.100.1, 11.0.0.1" })), "11.0.0.1");
});

Deno.test("clientIp on a local stack: only private hops, so the nearest one that is left", () => {
  assertEquals(clientIp(req({ xff: "127.0.0.1" })), "127.0.0.1");
  assertEquals(clientIp(req({ xff: "192.168.1.20, 172.18.0.1" })), "192.168.1.20");
});

Deno.test("clientIp: nothing usable is one shared bucket, never a caller-chosen string", () => {
  assertEquals(clientIp(req({})), "unknown");
  assertEquals(clientIp(req({ xff: "" })), "unknown");
  assertEquals(clientIp(req({ xff: " , " })), "unknown");
  assertEquals(clientIp(req({ cf: "not an address" })), "unknown");
  assertEquals(clientIp(req({ xff: "198.51.100.1, anything-i-like" })), "unknown");
  assertEquals(clientIp(req({ xff: "a".repeat(200) })), "unknown");
  // A malformed trusted header falls back to the chain instead of becoming a key.
  assertEquals(clientIp(req({ cf: "x".repeat(300), xff: "203.0.113.7" })), "203.0.113.7");
});
