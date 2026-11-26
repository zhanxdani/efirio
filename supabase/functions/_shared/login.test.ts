// The whole login path without a database: page -> bot -> page, and the link from the bot.
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { handleAuthStart } from "../auth-start/handler.ts";
import { handleAuthPoll } from "../auth-poll/handler.ts";
import { handleAuthExchange } from "../auth-exchange/handler.ts";
import { processUpdate } from "../bot-webhook/handler.ts";
import type { BotDeps } from "../bot-webhook/handler.ts";
import { exchangeLinkToken, issueLoginLink, LoginError } from "./login.ts";
import { FakeAuth, MemoryStore, RecordingTg } from "./testing.ts";

function world(now = new Date("2026-11-13T10:00:00Z")) {
  const clock = { t: now };
  const store = new MemoryStore();
  const auth = new FakeAuth(store);
  const tg = new RecordingTg();
  const ownerIds = new Set<number>([5]);
  const bot: BotDeps = { store, auth, tg, ownerIds, appUrl: "https://efirio.example", botUsername: "lefiriabot", webhookSecret: "s", now: () => clock.t };
  const call = (h: (r: Request, d: never) => Promise<Response>, deps: unknown, body: unknown, headers: Record<string, string> = {}) =>
    h(new Request("https://x/", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }), deps as never);
  const start = () =>
    call(handleAuthStart as never, { store, botUsername: "efirio_bot", now: () => clock.t }, {}, {
      "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120.0 Safari/537.36",
      "x-forwarded-for": "1.2.3.4",
    });
  const poll = (body: unknown, ip = "1.2.3.4") =>
    call(handleAuthPoll as never, { store, auth, ownerIds, now: () => clock.t }, body, { "x-forwarded-for": ip });
  const exchange = (body: unknown, ip = "1.2.3.4") =>
    call(handleAuthExchange as never, { store, auth, ownerIds, now: () => clock.t }, body, { "x-forwarded-for": ip });
  const tgMsg = (id: number, text: string) =>
    processUpdate({ message: { chat: { id, type: "private" }, from: { id, first_name: "Тест" }, text } }, bot);
  const tgCb = (id: number, data: string) => processUpdate({ callback_query: { id: "c", from: { id }, data } }, bot);
  return { clock, store, auth, tg, bot, start, poll, exchange, tgMsg, tgCb };
}

Deno.test("F-3: page creates a request, bot confirms with the right code, page gets one session", async () => {
  const w = world();
  await w.tgMsg(5, "/start"); // owner registers
  const started = await (await w.start()).json();
  assertEquals(started.match_code.length, 2);
  assert(started.tg_link.startsWith("https://t.me/efirio_bot?start=login_"));
  assert(!JSON.stringify(started).includes("secret_hash"));
  const { public_id: pid, secret, match_code } = started;

  assertEquals(await (await w.poll({ public_id: pid, secret })).json(), { status: "pending" });

  await w.tgMsg(5, `/start login_${pid}`);
  const buttons = w.tg.last().keyboard!.inline_keyboard[0]!;
  assertEquals(buttons.length, 3);
  await w.tgCb(5, buttons.find((b) => b.text === match_code)!.callback_data!);

  const done = await (await w.poll({ public_id: pid, secret })).json();
  assertEquals(done.status, "approved");
  assertEquals(done.session, { access_token: "at-5", refresh_token: "rt-5" });
  // once only
  assertEquals(await (await w.poll({ public_id: pid, secret })).json(), { status: "expired" });
});

Deno.test("F-3: a wrong code denies the page", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const { public_id: pid, secret, match_code } = await (await w.start()).json();
  await w.tgMsg(5, `/start login_${pid}`);
  const wrong = w.tg.last().keyboard!.inline_keyboard[0]!.find((b) => b.text !== match_code)!;
  await w.tgCb(5, wrong.callback_data!);
  assertEquals(await (await w.poll({ public_id: pid, secret })).json(), { status: "denied" });
});

Deno.test("F-3: a foreign code input cannot steal the session: the secret is required", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const { public_id: pid, match_code } = await (await w.start()).json();
  await w.tgMsg(5, `/start login_${pid}`);
  await w.tgCb(5, `lc:${pid}:${match_code}`);
  const res = await w.poll({ public_id: pid, secret: "0".repeat(64) });
  assertEquals(res.status, 404);
  assertEquals((await res.json()).error.code, "not_found");
});

Deno.test("F-3: the request lives 5 minutes", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const { public_id: pid, secret } = await (await w.start()).json();
  w.clock.t = new Date("2026-11-13T10:05:01Z");
  assertEquals(await (await w.poll({ public_id: pid, secret })).json(), { status: "expired" });
});

Deno.test("F-3: approval does not outlive the 5 minutes either", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const { public_id: pid, secret, match_code } = await (await w.start()).json();
  await w.tgMsg(5, `/start login_${pid}`);
  await w.tgCb(5, `lc:${pid}:${match_code}`);
  w.clock.t = new Date("2026-11-13T10:06:00Z");
  assertEquals(await (await w.poll({ public_id: pid, secret })).json(), { status: "expired" });
});

Deno.test("a blocked user is approved by the bot flow but gets no session", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const { public_id: pid, secret, match_code } = await (await w.start()).json();
  await w.tgMsg(5, `/start login_${pid}`);
  await w.tgCb(5, `lc:${pid}:${match_code}`);
  w.store.profiles[0]!.status = "blocked";
  const res = await w.poll({ public_id: pid, secret });
  assertEquals(res.status, 403);
});

Deno.test("is_owner follows OWNER_TELEGRAM_IDS at login", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  w.store.profiles[0]!.is_owner = false;
  const { public_id: pid, secret, match_code } = await (await w.start()).json();
  await w.tgMsg(5, `/start login_${pid}`);
  await w.tgCb(5, `lc:${pid}:${match_code}`);
  await w.poll({ public_id: pid, secret });
  assertEquals(w.store.profiles[0]!.is_owner, true);
});

Deno.test("F-4: the link token is exchanged once", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const url = w.tg.last().keyboard!.inline_keyboard[0]![0]!.url!;
  const token = url.split("#t=")[1]!;
  const first = await (await w.exchange({ token })).json();
  assertEquals(first.session, { access_token: "at-5", refresh_token: "rt-5" });
  const second = await w.exchange({ token });
  assertEquals(second.status, 401);
  assertEquals((await second.json()).error.code, "invalid_token");
});

Deno.test("F-4: the link lives 10 minutes; unknown tokens fail", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const token = w.tg.last().keyboard!.inline_keyboard[0]![0]!.url!.split("#t=")[1]!;
  w.clock.t = new Date("2026-11-13T10:10:01Z");
  assertEquals((await w.exchange({ token })).status, 401);
  assertEquals((await w.exchange({ token: "f".repeat(64) })).status, 401);
});

Deno.test("a device-login secret is not a valid link token", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const { secret } = await (await w.start()).json();
  assertEquals((await w.exchange({ token: secret })).status, 401);
});

Deno.test("exchangeLinkToken throws LoginError for a blocked user", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const link = await issueLoginLink(w.store, 5, "https://a.b", w.clock.t);
  w.store.profiles[0]!.status = "blocked";
  await assertRejects(
    () => exchangeLinkToken(w.store, w.auth, w.bot.ownerIds, { token: link.split("#t=")[1]!, now: w.clock.t }),
    LoginError,
    "blocked",
  );
});

Deno.test("only the hash of a secret or token is stored", async () => {
  const w = world();
  await w.tgMsg(5, "/start");
  const { secret } = await (await w.start()).json();
  const token = w.tg.last().keyboard!.inline_keyboard[0]![0]!.url!.split("#t=")[1]!;
  for (const l of w.store.logins) {
    assert(l.secret_hash !== secret && l.secret_hash !== token);
    assertEquals(l.secret_hash.length, 64);
  }
});

Deno.test("rate limit: the 11th request per minute from one IP is refused, per function", async () => {
  const w = world();
  for (let i = 0; i < 10; i++) assertEquals((await w.start()).status, 200);
  const res = await w.start();
  assertEquals(res.status, 429);
  assertEquals((await res.json()).error.code, "rate_limited");
  // poll and exchange have their own counters
  assertEquals((await w.poll({ public_id: "x", secret: "y" })).status, 404);
  assertEquals((await w.exchange({ token: "t".repeat(20) })).status, 401);
  // another IP is not affected
  for (let i = 0; i < 10; i++) await w.poll({ public_id: "x", secret: "y" }, "9.9.9.9");
  assertEquals((await w.poll({ public_id: "x", secret: "y" }, "9.9.9.9")).status, 429);
});

Deno.test("bad bodies are 400s, GET is 405, preflight is answered", async () => {
  const w = world();
  assertEquals((await w.poll({ public_id: 5 })).status, 400);
  assertEquals((await w.exchange({})).status, 400);
  const get = await handleAuthStart(new Request("https://x/", { method: "GET" }), { store: w.store, botUsername: "b", now: () => w.clock.t });
  assertEquals(get.status, 405);
  const opt = await handleAuthStart(new Request("https://x/", { method: "OPTIONS" }), { store: w.store, botUsername: "b", now: () => w.clock.t });
  assertEquals(opt.status, 200);
  assertEquals(opt.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");
});
