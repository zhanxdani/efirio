// Login from the Telegram Mini App (F-4a): the signature of initData is checked with the bot token, old data is
// refused, and the session goes only to a person who already has a profile and is not blocked.
import { assertEquals } from "jsr:@std/assert@1";
import { handleAuthTelegram } from "../auth-telegram/handler.ts";
import { processUpdate } from "../bot-webhook/handler.ts";
import type { BotDeps } from "../bot-webhook/handler.ts";
import { FakeAuth, MemoryStore, RecordingTg } from "./testing.ts";
import { verifyInitData, WEBAPP_MAX_AGE_S } from "./webapp.ts";

const TOKEN = "123456:TEST-TOKEN";
// Signed outside this code (Node crypto): auth_date = 2026-12-06T10:00:00Z, user id 5.
const VECTOR =
  "auth_date=1796551200&query_id=AAHdF6IQAAAAAN0XohDhrOrc&user=%7B%22id%22%3A5%2C%22first_name%22%3A%22%D0%A2%D0%B5%D1%81%D1%82%22%2C%22username%22%3A%22t%22%7D&hash=f5ba416153556fadd4ec287b7cdea8b3e351b0731fe5c89b2534635e7fb94c51";
const AT = new Date("2026-12-06T10:00:30Z");

const enc = new TextEncoder();
async function hmac(key: BufferSource, msg: string): Promise<Uint8Array<ArrayBuffer>> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}
/** What Telegram does: the fields, signed with the bot token. */
async function sign(fields: Record<string, string>, token = TOKEN): Promise<string> {
  const dcs = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  const hash = Array.from(await hmac(await hmac(enc.encode("WebAppData"), token), dcs), (b) => b.toString(16).padStart(2, "0")).join("");
  return new URLSearchParams({ ...fields, hash }).toString();
}
const sec = (d: Date) => String(Math.floor(d.getTime() / 1000));
const userOf = (id: number, extra: Record<string, unknown> = {}) => JSON.stringify({ id, first_name: "Тест", ...extra });

Deno.test("initData signed by Telegram is accepted and gives the Telegram id", async () => {
  assertEquals(await verifyInitData(VECTOR, TOKEN, AT), { ok: true, telegramId: 5 });
});

Deno.test("initData: a changed field, another bot's token or a missing hash is invalid", async () => {
  assertEquals(await verifyInitData(VECTOR.replace("%22id%22%3A5", "%22id%22%3A6"), TOKEN, AT), { ok: false, reason: "invalid" });
  assertEquals(await verifyInitData(VECTOR, "999:OTHER", AT), { ok: false, reason: "invalid" });
  assertEquals(await verifyInitData(VECTOR.replace(/&hash=.*/, ""), TOKEN, AT), { ok: false, reason: "invalid" });
  assertEquals(await verifyInitData(VECTOR.replace(/hash=\w+/, "hash=zz"), TOKEN, AT), { ok: false, reason: "invalid" });
  assertEquals(await verifyInitData(`${VECTOR}&extra=1`, TOKEN, AT), { ok: false, reason: "invalid" });
});

// A launch as real ones look (Bot API 8.0+): `query_id` and Telegram's own `signature` are signed too. The hash was
// computed apart from this code (Python hmac), so the test does not mirror the implementation.
const VECTOR_SIGNATURE =
  "auth_date=1796551200&query_id=AAF-test&signature=dGVzdC1zaWduYXR1cmUtZnJvbS10ZWxlZ3JhbQ&user=%7B%22id%22%3A5%2C%22first_name%22%3A%22%D0%90%D0%B9%D0%B3%D0%B5%D1%80%D0%B8%D0%BC%22%2C%22language_code%22%3A%22ru%22%7D&hash=da398e9725c8d505a740efd3e7a0c0ca6f30bb7e841b5793d7c76cad61c56bc3";

Deno.test("initData with query_id and signature (every real launch has them) is accepted; without the signature field it is not", async () => {
  assertEquals(await verifyInitData(VECTOR_SIGNATURE, TOKEN, AT), { ok: true, telegramId: 5 });
  const cut = VECTOR_SIGNATURE.replace("&signature=dGVzdC1zaWduYXR1cmUtZnJvbS10ZWxlZ3JhbQ", "");
  assertEquals(await verifyInitData(cut, TOKEN, AT), { ok: false, reason: "invalid" });
});

Deno.test("initData: a field given twice is invalid, whichever copy is first", async () => {
  assertEquals(await verifyInitData(`${VECTOR}&user=${encodeURIComponent(userOf(6))}`, TOKEN, AT), { ok: false, reason: "invalid" });
  assertEquals(await verifyInitData(`user=${encodeURIComponent(userOf(6))}&${VECTOR}`, TOKEN, AT), { ok: false, reason: "invalid" });
  assertEquals(await verifyInitData(`${VECTOR}&hash=${"a".repeat(64)}`, TOKEN, AT), { ok: false, reason: "invalid" });
});

Deno.test("initData: exactly an hour old is still good, a second more is expired; five minutes ahead is good, a second more is not", async () => {
  const signed = 1796551200; // auth_date of VECTOR
  const at = (s: number) => new Date((signed + s) * 1000);
  assertEquals((await verifyInitData(VECTOR, TOKEN, at(WEBAPP_MAX_AGE_S))).ok, true);
  assertEquals(await verifyInitData(VECTOR, TOKEN, at(WEBAPP_MAX_AGE_S + 1)), { ok: false, reason: "expired" });
  assertEquals((await verifyInitData(VECTOR, TOKEN, at(-300))).ok, true);
  assertEquals(await verifyInitData(VECTOR, TOKEN, at(-301)), { ok: false, reason: "invalid" });
});

Deno.test("initData older than an hour is expired; from the future is invalid", async () => {
  const late = new Date(AT.getTime() + (WEBAPP_MAX_AGE_S + 60) * 1000);
  assertEquals(await verifyInitData(VECTOR, TOKEN, late), { ok: false, reason: "expired" });
  const early = new Date("2026-12-06T09:50:00Z"); // signed ten minutes ahead of the server clock
  assertEquals(await verifyInitData(VECTOR, TOKEN, early), { ok: false, reason: "invalid" });
});

Deno.test("initData: no user, a bot, a broken user, garbage, an oversized string are invalid", async () => {
  const now = new Date("2026-12-06T10:00:00Z");
  const bad = [
    await sign({ auth_date: sec(now) }),
    await sign({ auth_date: sec(now), user: userOf(5, { is_bot: true }) }),
    await sign({ auth_date: sec(now), user: "{oops" }),
    await sign({ auth_date: sec(now), user: JSON.stringify({ id: "5" }) }),
    await sign({ auth_date: sec(now), user: JSON.stringify({ id: -3 }) }),
    await sign({ auth_date: "soon", user: userOf(5) }),
    await sign({ user: userOf(5) }),
    "",
    "not a query string",
    `${await sign({ auth_date: sec(now), user: userOf(5) })}&x=${"a".repeat(5000)}`,
  ];
  for (const s of bad) assertEquals(await verifyInitData(s, TOKEN, now), { ok: false, reason: "invalid" }, s.slice(0, 60));
});

function world() {
  const clock = { t: new Date("2026-12-06T10:00:00Z") };
  const store = new MemoryStore();
  const auth = new FakeAuth(store);
  const tg = new RecordingTg();
  const ownerIds = new Set<number>([5]);
  const bot: BotDeps = { store, auth, tg, ownerIds, appUrl: "https://efirio.example", botUsername: "lefiriabot", webhookSecret: "s", now: () => clock.t };
  const login = (body: unknown, init: { method?: string; ip?: string } = {}) =>
    handleAuthTelegram(
      new Request("https://x/", {
        method: init.method ?? "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": init.ip ?? "1.2.3.4" },
        ...(init.method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
      }),
      { store, auth, ownerIds, botToken: TOKEN, now: () => clock.t },
    );
  const tgMsg = (id: number, text: string) =>
    processUpdate({ message: { chat: { id, type: "private" }, from: { id, first_name: "Тест" }, text } }, bot);
  const data = (id: number, at = clock.t) => sign({ auth_date: sec(at), user: userOf(id) });
  return { clock, store, auth, login, tgMsg, data };
}

Deno.test("F-4a: a person with a profile opens the Mini App and gets a session at once", async () => {
  const w = world();
  await w.tgMsg(5, "/start"); // the owner registers in the bot
  const res = await w.login({ init_data: await w.data(5) });
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { session: { access_token: "at-5", refresh_token: "rt-5" } });
});

Deno.test("F-4a: no profile → 403 no_profile, blocked → 403 blocked: the same rule as the other logins", async () => {
  const w = world();
  const stranger = await w.login({ init_data: await w.data(77) });
  assertEquals(stranger.status, 403);
  assertEquals((await stranger.json()).error.code, "no_profile");

  await w.tgMsg(5, "/start");
  w.store.profiles[0]!.status = "blocked";
  const blocked = await w.login({ init_data: await w.data(5) });
  assertEquals(blocked.status, 403);
  assertEquals((await blocked.json()).error.code, "blocked");
});

Deno.test("F-4a: a forged signature → 401 invalid_init_data; old data → 401 init_data_expired; no session either way", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const forged = await w.login({ init_data: await sign({ auth_date: sec(w.clock.t), user: userOf(5) }, "999:OTHER") });
  assertEquals(forged.status, 401);
  assertEquals((await forged.json()).error.code, "invalid_init_data");

  const old = await w.login({ init_data: await w.data(5, new Date(w.clock.t.getTime() - 2 * 3600_000)) });
  assertEquals(old.status, 401);
  assertEquals((await old.json()).error.code, "init_data_expired");
});

Deno.test("F-4a: a bad body is 400, GET is 405, the 11th request a minute from one address is 429", async () => {
  const w = world();
  assertEquals((await w.login("{oops")).status, 400);
  assertEquals((await w.login({})).status, 400);
  assertEquals((await w.login("null")).status, 400); // JSON, but not an object
  assertEquals((await w.login("[]")).status, 400);
  assertEquals((await w.login({ init_data: 5 })).status, 400);
  assertEquals((await w.login({ init_data: "a".repeat(5000) })).status, 400);
  assertEquals((await w.login({}, { method: "GET" })).status, 405);

  const ip = "9.9.9.9";
  for (let i = 0; i < 10; i++) await w.login({}, { ip });
  const res = await w.login({ init_data: await w.data(5) }, { ip });
  assertEquals(res.status, 429);
  assertEquals((await res.json()).error.code, "rate_limited");
});
