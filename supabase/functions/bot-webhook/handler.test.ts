import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { ANNOUNCE_CONFIRM_MIN, ANNOUNCE_MAX, ANNOUNCE_ONCE_SEC, handleWebhook, parseCommand, processUpdate } from "./handler.ts";
import type { BotDeps } from "./handler.ts";
import { FakeAuth, MemoryStore, RecordingTg } from "../_shared/testing.ts";
import { TelegramError } from "../_shared/telegram.ts";
import { T } from "../_shared/bot-texts.ts";

function setup(opts: { owners?: number[] } = {}) {
  const store = new MemoryStore();
  const auth = new FakeAuth(store);
  const tg = new RecordingTg();
  const deps: BotDeps = {
    store, auth, tg,
    ownerIds: new Set(opts.owners ?? []),
    appUrl: "https://efirio.example",
    botUsername: "lefiriabot",
    webhookSecret: "sekret",
    now: () => new Date("2026-11-13T10:00:00Z"),
  };
  store.now = deps.now; // invite expiry is checked against the same clock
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
  // F-4b: the first button opens Lefiria inside Telegram (the Mini App), the second is the one-time link for a browser
  const rows = tg.last().keyboard!.inline_keyboard;
  assertEquals(rows[0], [{ text: "Открыть Lefiria", web_app: { url: "https://efirio.example" } }]);
  assertEquals(rows[1]![0]!.text, "Открыть в браузере");
  const url = rows[1]![0]!.url!;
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
  // F-4b: the link for a browser first (that is what /login is for), the Mini App next to it
  const rows = tg.last().keyboard!.inline_keyboard;
  assertEquals(rows[0]![0]!.text, "Войти");
  assert(rows[0]![0]!.url!.startsWith("https://efirio.example/auth#t="));
  assertEquals(rows[1], [{ text: "Открыть в Telegram", web_app: { url: "https://efirio.example" } }]);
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

// ---------- Доступ к демо (SPEC F-1, F-7a, F-7b, F-7c) ----------

const OWNER = 900;

Deno.test("owner /invite: a new 6-char one-use code for 7 days, link and share button", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await processUpdate(msg(OWNER, "/start"), deps); // the owner registers without a code
  await processUpdate(msg(OWNER, "/invite для Айгерим"), deps);
  assertEquals(store.invites.length, 1);
  const inv = store.invites[0]!;
  assert(/^[A-HJ-NP-Z2-9]{6}$/.test(inv.code), inv.code);
  assertEquals(inv.max_uses, 1);
  assertEquals(inv.note, "для Айгерим");
  assertEquals(inv.expires_at, "2026-11-20T10:00:00.000Z");
  assertEquals(inv.created_by, store.profiles[0]!.id);
  const reply = tg.last();
  assertStringIncludes(reply.text, `${inv.code.slice(0, 3)}-${inv.code.slice(3)}`);
  assertStringIncludes(reply.text, `https://t.me/lefiriabot?start=inv_${inv.code}`);
  assertStringIncludes(reply.keyboard!.inline_keyboard[0]![0]!.url!, "https://t.me/share/url?url=");
});

Deno.test("/requests is owner-only; /invite from a stranger asks for an invite, no code is made", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await processUpdate(msg(5, "/invite"), deps);
  assertStringIncludes(tg.last().text, "по приглашениям");
  await processUpdate(msg(5, "/requests"), deps);
  assertStringIncludes(tg.last().text, "только основатель");
  assertEquals(store.invites.length, 0);
});

Deno.test("a code typed by hand registers the person and binds the code to the account", async () => {
  const { deps, tg, store } = setup();
  store.addInvite({ code: "K7MP3Q" });
  await processUpdate(msg(5, " k7m-p3q "), deps);
  assertEquals(store.profiles.length, 1);
  assertEquals(store.profiles[0]!.telegram_id, 5);
  assertEquals(store.invites[0]!.used_by, store.profiles[0]!.id);
  assertStringIncludes(tg.last().text, "Привет");
});

Deno.test("one code is one person: the second person gets 'already used'", async () => {
  const { deps, tg, store } = setup();
  store.addInvite({ code: "K7MP3Q" });
  await processUpdate(msg(5, "K7MP3Q"), deps);
  await processUpdate(msg(6, "/start inv_K7MP3Q"), deps);
  assertEquals(store.profiles.length, 1);
  assertStringIncludes(tg.last().text, "уже использовано");
  assertEquals(store.invites[0]!.used_by, store.profiles[0]!.id);
});

Deno.test("more than 5 code attempts an hour are refused (typed and by link)", async () => {
  const { deps, tg, store } = setup();
  store.addInvite({ code: "K7MP3Q" });
  for (let i = 0; i < 3; i++) await processUpdate(msg(5, "AAAAAA"), deps);
  for (let i = 0; i < 2; i++) await processUpdate(msg(5, "/start inv_BBBBBB"), deps);
  await processUpdate(msg(5, "K7MP3Q"), deps); // the right code, but the limit is spent
  assertStringIncludes(tg.last().text, "Слишком много попыток");
  assertEquals(store.profiles.length, 0);
  assertEquals(store.invites[0]!.used_count, 0);
});

Deno.test("/start without a code shows the gate with 'Оставить заявку'", async () => {
  const { deps, tg } = setup();
  await processUpdate(msg(5, "/start"), deps);
  assertStringIncludes(tg.last().text, "по приглашениям");
  assertEquals(tg.last().keyboard!.inline_keyboard[0]![0]!.callback_data, "rq:new");
  await processUpdate(msg(5, "просто привет"), deps);
  assertStringIncludes(tg.last().text, "Оставь заявку".replace("Оставь", "оставь"));
});

Deno.test("application: /start demo → about → owner gets it with buttons → approve sends a personal code", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await processUpdate(msg(5, "/start demo"), deps);
  assertStringIncludes(tg.last().text, "Instagram");
  await processUpdate(msg(5, "@aigerim.blog, мама в декрете"), deps);
  const req = store.requests[0]!;
  assertEquals(req.status, "pending");
  assertEquals(req.about, "@aigerim.blog, мама в декрете");
  const toApplicant = tg.sent.find((s) => s.chatId === 5 && s.text.includes("Заявка у основателя"));
  assert(toApplicant);
  const toOwner = tg.sent.find((s) => s.chatId === OWNER)!;
  assertStringIncludes(toOwner.text, "@u5");
  assertStringIncludes(toOwner.text, "мама в декрете");
  assertEquals(toOwner.keyboard!.inline_keyboard[0]!.map((b) => b.callback_data), [`ra:${req.id}`, `rr:${req.id}`]);

  await processUpdate(cb(OWNER, `ra:${req.id}`), deps);
  assertEquals(req.status, "approved");
  const code = req.invite_code!;
  assert(/^[A-HJ-NP-Z2-9]{6}$/.test(code));
  assertEquals(store.invites.find((i) => i.code === code)!.max_uses, 1);
  const approved = tg.sent.find((s) => s.chatId === 5 && s.text.includes("Заявку одобрили"))!;
  assertEquals(approved.keyboard!.inline_keyboard[0]![0]!.url, `https://t.me/lefiriabot?start=inv_${code}`);
  assertStringIncludes(tg.sent.filter((s) => s.chatId === OWNER).at(-1)!.text, "отправлен");

  // the person enters with the personal code: account created and the code bound to it
  await processUpdate(msg(5, `/start inv_${code}`), deps);
  assertEquals(store.profiles.length, 1);
  assertEquals(store.invites.find((i) => i.code === code)!.used_by, store.profiles[0]!.id);

  // the second tap does nothing
  await processUpdate(cb(OWNER, `ra:${req.id}`), deps);
  assertEquals(tg.answered.at(-1)!.text, "Эта заявка уже решена.");
});

Deno.test("only the owner may decide an application", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await processUpdate(msg(5, "/start demo"), deps);
  await processUpdate(msg(5, "@blog"), deps);
  const req = store.requests[0]!;
  await processUpdate(cb(5, `ra:${req.id}`), deps);
  assertEquals(tg.answered.at(-1)!.text, "Это может только основатель.");
  assertEquals(req.status, "pending");
  assertEquals(store.invites.length, 0);
});

Deno.test("reject sends a polite refusal; a new application is possible later", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await processUpdate(cb(5, "rq:new"), deps);
  await processUpdate(msg(5, "@blog"), deps);
  await processUpdate(msg(5, "ещё раз"), deps);
  assertStringIncludes(tg.last().text, "уже у основателя");
  const req = store.requests[0]!;
  await processUpdate(cb(OWNER, `rr:${req.id}`), deps);
  assertEquals(req.status, "rejected");
  assertStringIncludes(tg.sent.filter((s) => s.chatId === 5).at(-1)!.text, "места в демо закончились");
  await processUpdate(msg(5, "/start demo"), deps);
  assertEquals(store.requests.length, 2);
});

Deno.test("owner /requests lists pending applications with buttons", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await processUpdate(msg(OWNER, "/requests"), deps);
  assertStringIncludes(tg.last().text, "Новых заявок нет");
  await processUpdate(msg(5, "/start demo"), deps);
  await processUpdate(msg(5, "@blog"), deps);
  await processUpdate(msg(OWNER, "/requests"), deps);
  assertEquals(tg.last().keyboard!.inline_keyboard[0]![0]!.callback_data, `ra:${store.requests[0]!.id}`);
});

// --- stage 5: /help, /invite for a blogger, /logout_all, /delete, the owner's commands (F-7, F-52, F-60) ---

async function blogger(deps: BotDeps, store: MemoryStore, id: number, code = `B${id}CDEFGH`.slice(0, 8)) {
  store.addInvite({ code, max_uses: 1, created_by: null });
  await processUpdate(msg(id, `/start inv_${code}`), deps);
  return store.profiles.find((p) => p.telegram_id === id)!;
}

Deno.test("/help: the blogger's commands; the owner also gets the owner's", async () => {
  const { deps, tg } = setup({ owners: [OWNER] });
  await processUpdate(msg(5, "/help"), deps);
  assertStringIncludes(tg.last().text, "/delete");
  assert(!tg.last().text.includes("/pause_all"));
  await processUpdate(msg(OWNER, "/help"), deps);
  assertStringIncludes(tg.last().text, "/pause_all");
});

Deno.test("a blogger's /invite (pilot, owner's decision): the demo application link to share, no code", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await blogger(deps, store, 5);
  const before = store.invites.length;
  await processUpdate(msg(5, "/invite"), deps);
  assertStringIncludes(tg.last().text, "заявку");
  const url = decodeURIComponent(tg.last().keyboard!.inline_keyboard[0]![0]!.url!);
  assertStringIncludes(url, "https://t.me/lefiriabot?start=demo");
  assertEquals(store.invites.length, before);
});

Deno.test("/logout_all revokes every session of that person; a stranger gets the invite message", async () => {
  const { deps, tg, store, auth } = setup();
  await processUpdate(msg(9, "/logout_all"), deps);
  assertStringIncludes(tg.last().text, "по приглашениям");
  await blogger(deps, store, 5);
  await processUpdate(msg(5, "/logout_all"), deps);
  assertEquals(auth.signedOut, [5]);
  assertStringIncludes(tg.last().text, "/login");
});

Deno.test("/delete asks first; «Отмена» keeps everything, a stale button does nothing, «Удалить навсегда» deletes", async () => {
  const { deps, tg, store, auth } = setup();
  const p = await blogger(deps, store, 5);
  await store.addUsage({ user_id: p.id, kind: "tts", units: { chars: 30 }, cost_usd: 0.001 });
  await processUpdate(msg(5, "/delete"), deps);
  const [yes, no] = tg.last().keyboard!.inline_keyboard[0]!;
  assertEquals(no!.callback_data, "dn");
  await processUpdate(cb(5, no!.callback_data!), deps);
  assertStringIncludes(tg.last().text, "Ничего не удалено");
  assertEquals(store.profiles.length, 1);

  const minute = Number(yes!.callback_data!.split(":")[1]);
  await processUpdate(cb(5, `dl:${minute - 11}`), deps);
  assertStringIncludes(tg.last().text, "устарело");
  assertEquals(store.profiles.length, 1);

  await processUpdate(cb(5, yes!.callback_data!), deps);
  assertEquals(auth.deleted, [p.id]);
  assertEquals(store.profiles.length, 0);
  assertEquals(store.usage[0]!.user_id, null, "the spend stays without the user");
  assertStringIncludes(tg.last().text, "удалены");
  await processUpdate(cb(5, yes!.callback_data!), deps);
  assertStringIncludes(tg.last().text, "Аккаунта уже нет");
});

Deno.test("the owner's commands are owner-only", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await blogger(deps, store, 5);
  for (const c of ["/users", "/stats", "/cap 10", "/limit 600", "/block 5", "/unblock 5", "/pause_all", "/resume_all", "/research 5", "/invite_new 5 14"]) {
    await processUpdate(msg(5, c), deps);
    assertStringIncludes(tg.last().text, "только основатель", c);
  }
  assertEquals(store.settings.paused, false);
  assertEquals(store.profiles.find((p) => p.telegram_id === 5)!.status, "active");
});

Deno.test("/users: name, Telegram id, last login, voice minutes for 7 days and the month's spend", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await processUpdate(msg(OWNER, "/start"), deps);
  const p = await blogger(deps, store, 5);
  await store.patchProfile(p.id, { last_seen_at: "2026-11-13T08:05:00Z" });
  await store.addUsage({ user_id: p.id, kind: "stt", units: { seconds: 300 }, cost_usd: 1.2 });
  await store.addUsage({ user_id: p.id, kind: "stt", units: { seconds: 900, research: 1 }, cost_usd: 0.1 });
  await processUpdate(msg(OWNER, "/users"), deps);
  const text = tg.last().text;
  assertStringIncludes(text, "Внутри: 2");
  assertStringIncludes(text, "основатель");
  assertStringIncludes(text, "Айгерим (@u5), ID 5");
  assertStringIncludes(text, "13.11, 14:05"); // Bishkek time
  assertStringIncludes(text, "голос за 7 дней: 5 мин");
  assertStringIncludes(text, "за месяц: 1,30 $");
});

Deno.test("/stats: the month's spend against the cap, by kind, and whether paid calls run", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await store.addUsage({ user_id: null, kind: "apify", units: { results: 30 }, cost_usd: 3 });
  await store.addUsage({ user_id: null, kind: "llm_live", units: { in: 1 }, cost_usd: 1.5 });
  await processUpdate(msg(OWNER, "/stats"), deps);
  const text = tg.last().text;
  assertStringIncludes(text, "Расход за ноябрь: 4,50 $ из 30,00 $ (15%)");
  assertStringIncludes(text, "Сбор роликов (Apify): 3,00 $");
  assertStringIncludes(text, "Разговор (Haiku): 1,50 $");
  assert(text.indexOf("Apify") < text.indexOf("Haiku"), "largest first");
  assertStringIncludes(text, "работают");
});

Deno.test("/cap and /limit change the settings within bounds; /pause_all and /resume_all switch paid calls", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await processUpdate(msg(OWNER, "/cap 45,5"), deps);
  assertEquals(store.settings.monthly_cap_usd, 45.5);
  assertStringIncludes(tg.last().text, "Потолок: 45,50 $");
  for (const bad of ["/cap", "/cap -1", "/cap 5000", "/cap много"]) {
    await processUpdate(msg(OWNER, bad), deps);
    assertStringIncludes(tg.last().text, "Формат: /cap", bad);
  }
  assertEquals(store.settings.monthly_cap_usd, 45.5);
  await processUpdate(msg(OWNER, "/limit 600"), deps);
  assertEquals(store.settings.daily_voice_seconds, 600);
  assertStringIncludes(tg.last().text, "600 с (10 мин)");
  await processUpdate(msg(OWNER, "/limit 10"), deps);
  assertStringIncludes(tg.last().text, "Формат: /limit");
  assertEquals(store.settings.daily_voice_seconds, 600);
  await processUpdate(msg(OWNER, "/pause_all"), deps);
  assertEquals(store.settings.paused, true);
  await processUpdate(msg(OWNER, "/resume_all"), deps);
  assertEquals(store.settings.paused, false);
});

Deno.test("/block closes access and every session; the owner cannot be blocked; /unblock opens it", async () => {
  const { deps, tg, store, auth } = setup({ owners: [OWNER] });
  await processUpdate(msg(OWNER, "/start"), deps);
  await blogger(deps, store, 5);
  await processUpdate(msg(OWNER, "/block"), deps);
  assertStringIncludes(tg.last().text, "Формат: /block");
  await processUpdate(msg(OWNER, "/block @nobody"), deps);
  assertStringIncludes(tg.last().text, "нет");
  await processUpdate(msg(OWNER, `/block ${OWNER}`), deps);
  assertStringIncludes(tg.last().text, "нельзя");
  await processUpdate(msg(OWNER, "/block @U5"), deps);
  assertEquals(store.profiles.find((p) => p.telegram_id === 5)!.status, "blocked");
  assertEquals(auth.signedOut, [5]);
  await processUpdate(msg(5, "/login"), deps);
  assertStringIncludes(tg.last().text, "закрыт");
  await processUpdate(msg(OWNER, "/unblock 5"), deps);
  assertEquals(store.profiles.find((p) => p.telegram_id === 5)!.status, "active");
});

Deno.test("/research <id> queues a run past the blogger's daily limit; none without competitors or while one runs", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  const p = await blogger(deps, store, 5);
  await processUpdate(msg(OWNER, "/research 5"), deps);
  assertStringIncludes(tg.last().text, "нет конкурентов");
  await store.addCompetitor(p.id, "aidana.vlog");
  const done = await store.createRun(p.id, "manual"); // the blogger's own run today
  store.runs.find((r) => r.id === done.id)!.state = "done";
  await processUpdate(msg(OWNER, "/research @u5"), deps);
  assertStringIncludes(tg.last().text, "в очередь");
  assertEquals(store.runs.at(-1)!.state, "queued");
  await processUpdate(msg(OWNER, "/research 5"), deps);
  assertStringIncludes(tg.last().text, "уже идёт");
  store.runs.at(-1)!.state = "done";
  store.settings.paused = true;
  await processUpdate(msg(OWNER, "/research 5"), deps);
  assertStringIncludes(tg.last().text, "не запущен");
});

Deno.test("/invite_new: a code for several people and days; bad numbers show the format", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await processUpdate(msg(OWNER, "/invite_new 5 14 блогеры Алматы"), deps);
  const inv = store.invites.at(-1)!;
  assertEquals(inv.max_uses, 5);
  assertEquals(inv.expires_at, "2026-11-27T10:00:00.000Z");
  assertEquals(inv.note, "блогеры Алматы");
  assertStringIncludes(tg.last().text, "Для 5 человек, действует 14 дней");
  for (const bad of ["/invite_new", "/invite_new 0 7", "/invite_new 51 7", "/invite_new 5 91", "/invite_new пять дней"]) {
    await processUpdate(msg(OWNER, bad), deps);
    assertStringIncludes(tg.last().text, "Формат: /invite_new", bad);
  }
});

// --- /announce (smarter Efi, 05.12.2026; F-60): the founder writes everyone once, with a preview and a confirmation ---

const cbOn = (id: number, data: string, messageId: number, text: string) => ({
  callback_query: { id: `cb${id}`, from: { id, first_name: "x" }, data, message: { message_id: messageId, text } },
});

Deno.test("/announce: only the founder; text required and at most 3500 characters", async () => {
  const { deps, tg } = setup({ owners: [OWNER] });
  await processUpdate(msg(5, "/announce Привет всем"), deps);
  assertEquals(tg.last().text, T.ownerOnly);
  await processUpdate(msg(OWNER, "/announce"), deps);
  assertEquals(tg.last().text, T.announceUsage);
  await processUpdate(msg(OWNER, `/announce ${"а".repeat(ANNOUNCE_MAX + 1)}`), deps);
  assertEquals(tg.last().text, T.announceUsage);
  assertEquals(ANNOUNCE_MAX, 3500);
  assertEquals(ANNOUNCE_CONFIRM_MIN, 10);
  await processUpdate(msg(OWNER, "/help"), deps);
  assertStringIncludes(tg.last().text, "/announce");
});

Deno.test("/announce: a preview with «Отправить всем» / «Отмена»; confirming sends once to active bloggers who did not block the bot", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  for (const id of [5, 6, 7, 8, 9]) await blogger(deps, store, id);
  await store.patchProfile(store.profiles.find((p) => p.telegram_id === 8)!.id, { bot_blocked: true });
  await store.patchProfile(store.profiles.find((p) => p.telegram_id === 9)!.id, { status: "blocked" });
  tg.failFor.set(7, new TelegramError(403, "Forbidden: bot was blocked by the user"));

  await processUpdate(msg(OWNER, "/announce Мы обновили политику.\nПодробнее: /privacy"), deps);
  const preview = tg.last();
  assertEquals(preview.chatId, OWNER);
  assertEquals(preview.text, "Разослать всем блогерам?\n\nМы обновили политику.\nПодробнее: /privacy");
  const [yes, no] = preview.keyboard!.inline_keyboard[0]!;
  assertEquals(yes!.text, "Отправить всем");
  assertEquals(no!.text, "Отмена");
  assertEquals(no!.callback_data, "ax");
  const minute = Math.floor(deps.now().getTime() / 60_000);
  assertEquals(yes!.callback_data, `an:${minute}`);

  tg.sent = [];
  await processUpdate(cbOn(5, yes!.callback_data!, 77, preview.text), deps);
  assertEquals(tg.sent.length, 0, "a blogger pressing the button sends nothing");
  assertEquals(tg.answered.at(-1)!.text, T.ownerOnly);

  await processUpdate(cbOn(OWNER, yes!.callback_data!, 77, preview.text), deps);
  const out = tg.sent.filter((m) => m.chatId !== OWNER);
  assertEquals(out.map((m) => m.chatId).sort(), [5, 6]);
  for (const m of out) assertEquals(m.text, "Мы обновили политику.\nПодробнее: /privacy");
  assertEquals(store.profiles.find((p) => p.telegram_id === 7)!.bot_blocked, true, "a 403 marks the blogger");
  assertEquals(tg.last().chatId, OWNER);
  assertEquals(tg.last().text, "Отправлено 2, не доставлено 1.");

  const before = tg.sent.length;
  await processUpdate(cbOn(OWNER, yes!.callback_data!, 77, preview.text), deps);
  assertEquals(tg.sent.length, before, "the same button never sends twice");
});

Deno.test("/announce: a button older than 10 minutes is stale; «Отмена» sends nothing", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await blogger(deps, store, 5);
  const minute = Math.floor(deps.now().getTime() / 60_000);
  const text = "Разослать всем блогерам?\n\nПривет";
  tg.sent = [];
  await processUpdate(cbOn(OWNER, `an:${minute - 11}`, 78, text), deps);
  assertEquals(tg.sent.map((m) => [m.chatId, m.text]), [[OWNER, T.announceExpired]]);
  await processUpdate(cbOn(OWNER, "ax", 78, text), deps);
  assertEquals(tg.last().text, T.announceCancelled);
  assertEquals(tg.sent.filter((m) => m.chatId === 5).length, 0);
});

Deno.test("/announce: «once» is held for 30 days, so a press around an hour or day boundary cannot send twice", async () => {
  const { deps, tg, store } = setup({ owners: [OWNER] });
  await blogger(deps, store, 5);
  const windows: [string, number][] = [];
  const hit = store.rateLimitHit.bind(store);
  store.rateLimitHit = (key: string, max: number, sec: number) => {
    windows.push([key, sec]);
    return hit(key, max, sec);
  };
  const minute = Math.floor(deps.now().getTime() / 60_000);
  tg.sent = [];
  await processUpdate(cbOn(OWNER, `an:${minute}`, 79, "Разослать всем блогерам?\n\nПривет"), deps);
  assertEquals(windows, [["announce:79", ANNOUNCE_ONCE_SEC]]);
  assertEquals(ANNOUNCE_ONCE_SEC, 30 * 86_400);
  assertEquals(tg.sent.filter((m) => m.chatId === 5).length, 1);
});
