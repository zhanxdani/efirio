import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { handleWebhook, parseCommand, processUpdate } from "./handler.ts";
import type { BotDeps } from "./handler.ts";
import { FakeAuth, MemoryStore, RecordingTg } from "../_shared/testing.ts";
import { TelegramError } from "../_shared/telegram.ts";

function setup(opts: { owners?: number[] } = {}) {
  const store = new MemoryStore();
  const auth = new FakeAuth(store);
  const tg = new RecordingTg();
  const deps: BotDeps = {
    store, auth, tg,
    ownerIds: new Set(opts.owners ?? []),
    appUrl: "https://efirio.example",
    webhookSecret: "sekret",
    now: () => new Date("2026-11-13T10:00:00Z"),
  };
  return { store, auth, tg, deps };
}

const msg = (id: number, text: string, name = "Айгерим") => ({
  message: { chat: { id, type: "private" }, from: { id, first_name: name, username: `u${id}` }, text },
});
const cb = (id: number, data: string) => ({ callback_query: { id: `cb${id}`, from: { id, first_name: "x" }, data } });

Deno.test("parseCommand", () => {
  assertEquals(parseCommand("/start inv_ABCDEFGH"), { cmd: "start", arg: "inv_ABCDEFGH" });
  assertEquals(parseCommand("/start@efirio_bot"), { cmd: "start", arg: "" });
  assertEquals(parseCommand("/LOGIN"), { cmd: "login", arg: "" });
  assertEquals(parseCommand("привет"), null);
});

Deno.test("webhook rejects a wrong or missing secret", async () => {
  const { deps } = setup();
  const mk = (h: Record<string, string>) => new Request("https://x/", { method: "POST", headers: h, body: "{}" });
  assertEquals((await handleWebhook(mk({}), deps)).status, 401);
  assertEquals((await handleWebhook(mk({ "X-Telegram-Bot-Api-Secret-Token": "nope" }), deps)).status, 401);
  assertEquals((await handleWebhook(mk({ "X-Telegram-Bot-Api-Secret-Token": "sekret" }), deps)).status, 200);
  assertEquals((await handleWebhook(new Request("https://x/", { method: "GET" }), deps)).status, 405);
});

Deno.test("webhook answers 200 even if processing throws (Telegram must not retry)", async () => {
  const { deps, tg } = setup();
  tg.failWith = new Error("network down");
  const res = await handleWebhook(
    new Request("https://x/", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "sekret" }, body: JSON.stringify(msg(1, "/help")) }),
    deps,
  );
  assertEquals(res.status, 200);
});

Deno.test("/start without an invite is refused politely", async () => {
  const { deps, tg, store } = setup();
  await processUpdate(msg(1, "/start"), deps);
  assertStringIncludes(tg.last().text, "по приглашениям");
  assertEquals(store.profiles.length, 0);
});

Deno.test("/start inv_<code>: creates the user, counts the invite, greets with an open button", async () => {
  const { deps, tg, store } = setup();
  store.addInvite({ code: "ABCDEFGH", max_uses: 2, created_by: "inviter-1" });
  await processUpdate(msg(5, "/start inv_ABCDEFGH"), deps);
  assertEquals(store.profiles.length, 1);
  const p = store.profiles[0]!;
  assertEquals(p.telegram_id, 5);
  assertEquals(p.display_name, "Айгерим");
  assertEquals(p.is_owner, false);
  assertEquals(store.invites[0]!.used_count, 1);
  assertStringIncludes(tg.last().text, "Привет, Айгерим");
  const url = tg.last().keyboard!.inline_keyboard[0]![0]!.url!;
  assert(/^https:\/\/efirio\.example\/auth#t=[0-9a-f]{64}$/.test(url), url);
  // the link is a one-time login request for this Telegram user
  assertEquals(store.logins.length, 1);
  assertEquals(store.logins[0]!.kind, "link");
  assertEquals(store.logins[0]!.telegram_id, 5);
});

Deno.test("invite is case-insensitive, and a known user does not burn a second use", async () => {
  const { deps, store } = setup();
  store.addInvite({ code: "ABCDEFGH", max_uses: 5 });
  await processUpdate(msg(5, "/start inv_abcdefgh"), deps);
  await processUpdate(msg(5, "/start inv_ABCDEFGH"), deps);
  assertEquals(store.profiles.length, 1);
  assertEquals(store.invites[0]!.used_count, 1);
});

Deno.test("used-up, expired, unknown and malformed invites create nobody", async () => {
  const { deps, tg, store } = setup();
  store.addInvite({ code: "USEDUPAA", max_uses: 1, used_count: 1 });
  store.addInvite({ code: "OLDCODE2", expires_at: "2026-11-01T00:00:00Z" });
  await processUpdate(msg(1, "/start inv_USEDUPAA"), deps);
  assertStringIncludes(tg.last().text, "уже использовано");
  await processUpdate(msg(2, "/start inv_OLDCODE2"), deps);
  assertStringIncludes(tg.last().text, "по приглашениям");
  await processUpdate(msg(3, "/start inv_NOSUCH22"), deps);
  assertStringIncludes(tg.last().text, "по приглашениям");
  await processUpdate(msg(4, "/start inv_x"), deps);
  assertStringIncludes(tg.last().text, "по приглашениям");
  assertEquals(store.profiles.length, 0);
});

Deno.test("a failed registration gives the invite use back", async () => {
  const { deps, store, auth } = setup();
  store.addInvite({ code: "ABCDEFGH", max_uses: 1 });
  auth.ensureUser = () => Promise.reject(new Error("auth down"));
  let threw = false;
  try {
    await processUpdate(msg(5, "/start inv_ABCDEFGH"), deps);
  } catch {
    threw = true;
  }
  assert(threw);
  assertEquals(store.invites[0]!.used_count, 0);
  assertEquals(store.profiles.length, 0);
});

Deno.test("an owner registers without an invite and gets is_owner", async () => {
  const { deps, store } = setup({ owners: [9] });
  await processUpdate(msg(9, "/start"), deps);
  assertEquals(store.profiles.length, 1);
  assertEquals(store.profiles[0]!.is_owner, true);
});

Deno.test("blocked users get nothing but a refusal", async () => {
  const { deps, tg, store } = setup();
  store.addInvite({ code: "ABCDEFGH", max_uses: 5 });
  await processUpdate(msg(5, "/start inv_ABCDEFGH"), deps);
  store.profiles[0]!.status = "blocked";
  const links = store.logins.length;
  await processUpdate(msg(5, "/start"), deps);
  assertStringIncludes(tg.last().text, "закрыт");
  await processUpdate(msg(5, "/login"), deps);
  assertStringIncludes(tg.last().text, "закрыт");
  assertEquals(store.logins.length, links);
});

Deno.test("/login sends a 10-minute link; strangers get the invite message", async () => {
  const { deps, tg, store } = setup();
  await processUpdate(msg(7, "/login"), deps);
  assertStringIncludes(tg.last().text, "по приглашениям");
  store.addInvite({ code: "ABCDEFGH", max_uses: 5 });
  await processUpdate(msg(7, "/start inv_ABCDEFGH"), deps);
  await processUpdate(msg(7, "/login"), deps);
  assertStringIncludes(tg.last().text, "10 минут");
  assertEquals(store.logins.at(-1)!.expires_at, "2026-11-13T10:10:00.000Z");
});

Deno.test("/stop and /resume toggle notifications; unknown commands and plain text get hints", async () => {
  const { deps, tg, store } = setup({ owners: [3] });
  await processUpdate(msg(3, "/start"), deps);
  await processUpdate(msg(3, "/stop"), deps);
  assertEquals(store.profiles[0]!.notifications, false);
  await processUpdate(msg(3, "/resume"), deps);
  assertEquals(store.profiles[0]!.notifications, true);
  await processUpdate(msg(3, "/dance"), deps);
  assertStringIncludes(tg.last().text, "Не знаю");
  await processUpdate(msg(3, "привет"), deps);
  assertStringIncludes(tg.last().text, "/login");
});

Deno.test("group chats are ignored", async () => {
  const { deps, tg } = setup();
  await processUpdate({ message: { chat: { id: -100, type: "supergroup" }, from: { id: 1 }, text: "/start" } }, deps);
  assertEquals(tg.sent.length, 0);
});

Deno.test("a 403 from Telegram marks the user as having blocked the bot", async () => {
  const { deps, tg, store } = setup({ owners: [3] });
  await processUpdate(msg(3, "/start"), deps);
  tg.failWith = new TelegramError(403, "Forbidden: bot was blocked by the user");
  await processUpdate(msg(3, "/help"), deps);
  assertEquals(store.profiles[0]!.bot_blocked, true);
  // /start from the same user clears the flag
  await processUpdate(msg(3, "/start"), deps);
  assertEquals(store.profiles[0]!.bot_blocked, false);
});

// --- login confirmation by code (F-3)

async function deviceRequest(store: MemoryStore, over: Partial<{ expires_at: string; user_agent: string }> = {}) {
  return await store.createLoginRequest({
    kind: "device", public_id: "pubid0123456789a", secret_hash: "h", match_code: "42",
    user_agent: over.user_agent ?? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/120.0 Safari/537.36",
    telegram_id: null, expires_at: over.expires_at ?? "2026-11-13T10:05:00Z",
  });
}

async function registered(owner = 5) {
  const s = setup({ owners: [owner] });
  await processUpdate(msg(owner, "/start"), s.deps);
  s.tg.sent.length = 0;
  return s;
}

Deno.test("login_<id>: asks for the code with three buttons plus «not me», names the device", async () => {
  const { deps, tg, store } = await registered();
  const req = await deviceRequest(store);
  await processUpdate(msg(5, `/start login_${req.public_id}`), deps);
  assertStringIncludes(tg.last().text, "Chrome, macOS");
  const rows = tg.last().keyboard!.inline_keyboard;
  assertEquals(rows[0]!.length, 3);
  assertEquals(rows[0]!.map((b) => b.callback_data!.split(":")[2]).includes("42"), true);
  assertEquals(rows[1]![0]!.text, "Это не я");
  assertEquals(store.logins.find((l) => l.id === req.id)!.telegram_id, 5);
});

Deno.test("the right code approves the request", async () => {
  const { deps, tg, store } = await registered();
  const req = await deviceRequest(store);
  await processUpdate(msg(5, `/start login_${req.public_id}`), deps);
  await processUpdate(cb(5, `lc:${req.public_id}:42`), deps);
  assertEquals(store.logins.find((l) => l.id === req.id)!.status, "approved");
  assertStringIncludes(tg.last().text, "Готово");
});

Deno.test("a wrong code or «not me» denies the request for good", async () => {
  for (const data of ["lc:pubid0123456789a:17", "ld:pubid0123456789a"]) {
    const { deps, tg, store } = await registered();
    const req = await deviceRequest(store);
    await processUpdate(msg(5, `/start login_${req.public_id}`), deps);
    await processUpdate(cb(5, data), deps);
    assertEquals(store.logins.find((l) => l.id === req.id)!.status, "denied");
    assertStringIncludes(tg.last().text, "отклонён");
    // the right code afterwards changes nothing
    await processUpdate(cb(5, "lc:pubid0123456789a:42"), deps);
    assertEquals(store.logins.find((l) => l.id === req.id)!.status, "denied");
  }
});

Deno.test("another Telegram user cannot open or answer someone else's login request", async () => {
  const { deps, tg, store } = await registered(5);
  await processUpdate(msg(6, "/start"), { ...deps, ownerIds: new Set([5, 6]) });
  const req = await deviceRequest(store);
  await processUpdate(msg(5, `/start login_${req.public_id}`), deps);
  tg.sent.length = 0;
  await processUpdate(msg(6, `/start login_${req.public_id}`), deps);
  assertStringIncludes(tg.last().text, "занят");
  await processUpdate(cb(6, `lc:${req.public_id}:42`), deps);
  assertEquals(store.logins.find((l) => l.id === req.id)!.status, "pending");
});

Deno.test("an expired or unknown login request is refused", async () => {
  const { deps, tg, store } = await registered();
  const old = await deviceRequest(store, { expires_at: "2026-11-13T09:00:00Z" });
  await processUpdate(msg(5, `/start login_${old.public_id}`), deps);
  assertStringIncludes(tg.last().text, "устарел");
  await processUpdate(msg(5, "/start login_doesnotexist0000"), deps);
  assertStringIncludes(tg.last().text, "устарел");
  // expiry between "start" and the click
  const req = await store.createLoginRequest({
    kind: "device", public_id: "late000000000000", secret_hash: "h2", match_code: "11",
    user_agent: null, telegram_id: 5, expires_at: "2026-11-13T09:59:00Z",
  });
  await processUpdate(cb(5, `lc:${req.public_id}:11`), deps);
  assertEquals(store.logins.find((l) => l.id === req.id)!.status, "expired");
});

Deno.test("a stranger (no profile) cannot start a device login", async () => {
  const { deps, tg, store } = setup();
  const req = await deviceRequest(store);
  await processUpdate(msg(5, `/start login_${req.public_id}`), deps);
  assertStringIncludes(tg.last().text, "по приглашениям");
  assertEquals(store.logins.find((l) => l.id === req.id)!.telegram_id, null);
});

Deno.test("garbage callbacks are ignored", async () => {
  const { deps, tg } = await registered();
  await processUpdate(cb(5, "zz:1:2"), deps);
  await processUpdate({ callback_query: { id: "x", from: { id: 5 } } }, deps);
  assertEquals(tg.answered.length, 2);
});
