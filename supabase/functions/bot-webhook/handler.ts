// Telegram webhook (SPEC §9.1): /start with inv_<code>, demo and login_<public_id>, /login, the login confirmation by code,
// demo access (SPEC F-7a, F-7b, F-7c): a code typed by hand, applications the owner decides with buttons, /invite and /requests.
// Owner commands from §4.13 except /invite and /requests, personal invites (F-7), /logout_all, /delete and the digest belong to later stages.
// TODO(spec): SPEC §6 names grammY; this is a thin handler over the Bot API so the logic is testable without it.
import { codeChoices, describeUserAgent, isInviteCode, newInviteCode, normalizeTypedCode, prettyCode, timingSafeEqual } from "../_shared/auth.ts";
import { T } from "../_shared/bot-texts.ts";
import { fail } from "../_shared/cors.ts";
import { issueLoginLink } from "../_shared/login.ts";
import type { AuthService, Store } from "../_shared/store.ts";
import { TelegramError } from "../_shared/telegram.ts";
import type { InlineKeyboard, Tg } from "../_shared/telegram.ts";
import type { AccessRequest, Profile } from "../_shared/types.ts";

export interface BotDeps {
  store: Store;
  auth: AuthService;
  tg: Tg;
  ownerIds: Set<number>;
  appUrl: string;
  botUsername: string;
  webhookSecret: string;
  now: () => Date;
}

interface TgUser {
  id: number;
  first_name?: string;
  username?: string;
}
interface TgUpdate {
  message?: { chat: { id: number; type: string }; from?: TgUser; text?: string };
  callback_query?: { id: string; from: TgUser; data?: string };
}

/** Код от основателя: один человек, 7 дней (SPEC F-7b, F-7c). */
const INVITE_DAYS = 7;
/** Не больше 5 попыток кода в час с одного аккаунта Telegram (SPEC F-7a). */
const CODE_TRIES = 5;
/** Не больше 3 заявок в сутки (SPEC F-7b). */
const REQUESTS_PER_DAY = 3;

export function parseCommand(text: string): { cmd: string; arg: string } | null {
  const m = /^\/([a-zA-Z0-9_]+)(?:@\w+)?(?:\s+(.*))?$/s.exec(text.trim());
  return m ? { cmd: m[1]!.toLowerCase(), arg: (m[2] ?? "").trim() } : null;
}

function eqSecret(a: string | null, b: string): boolean {
  return a !== null && timingSafeEqual(a, b);
}

export async function handleWebhook(req: Request, deps: BotDeps): Promise<Response> {
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);
  if (!eqSecret(req.headers.get("X-Telegram-Bot-Api-Secret-Token"), deps.webhookSecret)) {
    return fail("unauthorized", "bad webhook secret", 401);
  }
  let update: TgUpdate;
  try {
    update = await req.json();
  } catch {
    return fail("bad_request", "body must be JSON");
  }
  try {
    await processUpdate(update, deps);
  } catch (e) {
    // Always 200: Telegram would retry the same update forever.
    console.error("bot-webhook", e);
  }
  return new Response("ok");
}

export async function processUpdate(update: TgUpdate, deps: BotDeps): Promise<void> {
  if (update.callback_query) return await onCallback(update.callback_query, deps);
  const m = update.message;
  if (!m?.from || m.chat.type !== "private" || typeof m.text !== "string") return;
  const chatId = m.chat.id;
  const cmd = parseCommand(m.text);
  if (!cmd) return await onText(m.from, chatId, m.text, deps);
  switch (cmd.cmd) {
    case "start":
      return await onStart(m.from, chatId, cmd.arg, deps);
    case "login":
      return await onLogin(m.from, chatId, deps);
    case "help":
      return await send(deps, chatId, T.help);
    case "stop":
    case "resume":
      return await onNotifications(m.from, chatId, cmd.cmd === "resume", deps);
    case "invite":
      return await onInvite(m.from, chatId, cmd.arg, deps);
    case "requests":
      return await onRequests(m.from, chatId, deps);
    default:
      return await send(deps, chatId, T.unknownCommand);
  }
}

/** sendMessage that records a 403 (the user blocked the bot) instead of failing (SPEC F-53). */
async function send(deps: BotDeps, chatId: number, text: string, keyboard?: InlineKeyboard): Promise<void> {
  try {
    await deps.tg.sendMessage(chatId, text, keyboard);
  } catch (e) {
    if (e instanceof TelegramError && e.isBlocked) {
      const p = await deps.store.getProfileByTelegramId(chatId);
      if (p) await deps.store.patchProfile(p.id, { bot_blocked: true });
      return;
    }
    throw e;
  }
}

async function sendWelcome(deps: BotDeps, chatId: number, profile: Profile, from: TgUser) {
  const link = await issueLoginLink(deps.store, from.id, deps.appUrl, deps.now());
  const name = profile.display_name ?? from.first_name ?? "блогер";
  await send(deps, chatId, T.welcome(name), { inline_keyboard: [[{ text: T.openButton, url: link }]] });
}

const inviteLink = (deps: BotDeps, code: string) => `https://t.me/${deps.botUsername}?start=inv_${code}`;
const gateKeyboard: InlineKeyboard = { inline_keyboard: [[{ text: T.requestButton, callback_data: "rq:new" }]] };

async function onStart(from: TgUser, chatId: number, payload: string, deps: BotDeps) {
  if (payload.startsWith("login_")) return await onLoginStart(from, chatId, payload.slice("login_".length), deps);

  const existing = await deps.store.getProfileByTelegramId(from.id);
  if (existing) {
    if (existing.status === "blocked") return await send(deps, chatId, T.blocked);
    await deps.store.patchProfile(existing.id, { bot_blocked: false, tg_username: from.username ?? null });
    return await sendWelcome(deps, chatId, existing, from);
  }

  // TODO(spec): owners (OWNER_TELEGRAM_IDS) may enter without an invite: someone has to create the first invites.
  if (deps.ownerIds.has(from.id)) return void (await register(from, chatId, null, null, deps));
  if (payload === "demo") return await startRequest(from, chatId, deps);
  if (!payload.startsWith("inv_")) return await send(deps, chatId, T.gate, gateKeyboard);
  await tryInvite(from, chatId, payload.slice("inv_".length).toUpperCase(), deps);
}

/** Код по ссылке или руками (SPEC F-2, F-7a): проверка, регистрация и привязка кода к аккаунту. */
async function tryInvite(from: TgUser, chatId: number, code: string, deps: BotDeps) {
  if (!(await deps.store.rateLimitHit(`invite:${from.id}`, CODE_TRIES, 3600))) return await send(deps, chatId, T.inviteTooMany);
  if (!isInviteCode(code)) return await send(deps, chatId, T.gate, gateKeyboard);

  const redeemed = await deps.store.redeemInvite(code);
  if (redeemed.result === "ok") {
    let profile: Profile;
    try {
      profile = await register(from, chatId, code, redeemed.created_by, deps);
    } catch (e) {
      await deps.store.refundInvite(code); // the invite must not burn on a failed registration
      throw e;
    }
    await deps.store.bindInvite(code, profile.id);
    return;
  }
  if (redeemed.result === "used_up") return await send(deps, chatId, T.inviteUsedUp);
  await send(deps, chatId, T.gate, gateKeyboard);
}

async function register(from: TgUser, chatId: number, inviteCode: string | null, invitedBy: string | null, deps: BotDeps): Promise<Profile> {
  const id = await deps.auth.ensureUser(from.id);
  const profile = await deps.store.createProfile({
    id,
    telegram_id: from.id,
    tg_username: from.username ?? null,
    first_name: from.first_name ?? null,
    display_name: from.first_name ?? null,
    is_owner: deps.ownerIds.has(from.id),
    invited_by: invitedBy,
    invite_code: inviteCode,
    locale: "ru",
  });
  await sendWelcome(deps, chatId, profile, from);
  return profile;
}

/** Обычное сообщение: у новичка это код или текст заявки (SPEC F-7a, F-7b). */
async function onText(from: TgUser, chatId: number, text: string, deps: BotDeps) {
  if (await deps.store.getProfileByTelegramId(from.id)) return await send(deps, chatId, T.help);
  const code = normalizeTypedCode(text);
  if (code) return await tryInvite(from, chatId, code, deps);

  const open = await deps.store.openRequest(from.id);
  if (open?.status === "asked") {
    const about = text.trim().slice(0, 500);
    if (!about) return await send(deps, chatId, T.requestAsk);
    const req = await deps.store.submitRequest(open.id, about);
    if (!req) return await send(deps, chatId, T.requestWaiting);
    await send(deps, chatId, T.requestSent);
    return await notifyOwners(req, deps);
  }
  if (open?.status === "pending") return await send(deps, chatId, T.requestWaiting);
  await send(deps, chatId, T.gate, gateKeyboard);
}

async function startRequest(from: TgUser, chatId: number, deps: BotDeps) {
  const open = await deps.store.openRequest(from.id);
  if (open?.status === "pending") return await send(deps, chatId, T.requestWaiting);
  if (open?.status === "asked") return await send(deps, chatId, T.requestAsk);
  if (!(await deps.store.rateLimitHit(`request:${from.id}`, REQUESTS_PER_DAY, 86400))) return await send(deps, chatId, T.requestTooMany);
  await deps.store.createRequest({ telegram_id: from.id, tg_username: from.username ?? null, first_name: from.first_name ?? null });
  await send(deps, chatId, T.requestAsk);
}

function who(r: Pick<AccessRequest, "first_name" | "tg_username" | "telegram_id">): string {
  const name = r.first_name ?? "Без имени";
  return `${name}${r.tg_username ? ` (@${r.tg_username})` : ""}, Telegram ID ${r.telegram_id}`;
}

function decideKeyboard(id: string): InlineKeyboard {
  return { inline_keyboard: [[{ text: T.approveButton, callback_data: `ra:${id}` }, { text: T.rejectButton, callback_data: `rr:${id}` }]] };
}

async function notifyOwners(req: AccessRequest, deps: BotDeps) {
  for (const ownerId of deps.ownerIds) {
    await send(deps, ownerId, T.requestNotify(who(req), req.about ?? ""), decideKeyboard(req.id));
  }
}

/** Новый одноразовый код на 7 дней (SPEC F-7c). Повтор при редком совпадении кода. */
async function createOwnerInvite(deps: BotDeps, ownerTelegramId: number, note: string | null): Promise<string> {
  const owner = await deps.store.getProfileByTelegramId(ownerTelegramId);
  const expires = new Date(deps.now().getTime() + INVITE_DAYS * 86400_000).toISOString();
  for (let attempt = 0; ; attempt++) {
    const code = newInviteCode();
    try {
      await deps.store.createInvite({ code, created_by: owner?.id ?? null, max_uses: 1, expires_at: expires, note: note ? note.slice(0, 200) : null });
      return code;
    } catch (e) {
      if (attempt >= 4) throw e;
    }
  }
}

async function onInvite(from: TgUser, chatId: number, arg: string, deps: BotDeps) {
  if (!deps.ownerIds.has(from.id)) return await send(deps, chatId, T.ownerOnly);
  const code = await createOwnerInvite(deps, from.id, arg || null);
  const link = inviteLink(deps, code);
  const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(T.inviteShareText)}`;
  await send(deps, chatId, T.inviteCreated(prettyCode(code), link, arg || null), { inline_keyboard: [[{ text: T.shareButton, url: share }]] });
}

async function onRequests(from: TgUser, chatId: number, deps: BotDeps) {
  if (!deps.ownerIds.has(from.id)) return await send(deps, chatId, T.ownerOnly);
  const list = await deps.store.pendingRequests(10);
  if (!list.length) return await send(deps, chatId, T.requestsNone);
  for (const r of list) await send(deps, chatId, T.requestNotify(who(r), r.about ?? ""), decideKeyboard(r.id));
}

async function onLogin(from: TgUser, chatId: number, deps: BotDeps) {
  const profile = await deps.store.getProfileByTelegramId(from.id);
  if (!profile) return await send(deps, chatId, T.inviteRequired);
  if (profile.status === "blocked") return await send(deps, chatId, T.blocked);
  const link = await issueLoginLink(deps.store, from.id, deps.appUrl, deps.now());
  await send(deps, chatId, T.loginLink, { inline_keyboard: [[{ text: T.loginButton, url: link }]] });
}

/** t.me/<bot>?start=login_<public_id>: ask which code the login page shows (SPEC F-3). */
async function onLoginStart(from: TgUser, chatId: number, publicId: string, deps: BotDeps) {
  const profile = await deps.store.getProfileByTelegramId(from.id);
  if (!profile) return await send(deps, chatId, T.inviteRequired);
  if (profile.status === "blocked") return await send(deps, chatId, T.blocked);

  const req = await deps.store.findLoginByPublicId(publicId);
  if (!req || req.kind !== "device" || req.status !== "pending" || new Date(req.expires_at) <= deps.now() || !req.match_code) {
    return await send(deps, chatId, T.loginExpired);
  }
  if (req.telegram_id !== null && req.telegram_id !== from.id) return await send(deps, chatId, T.loginTaken);
  if (req.telegram_id === null && !(await deps.store.bindLoginTelegram(req.id, from.id))) {
    return await send(deps, chatId, T.loginTaken);
  }
  const codes = codeChoices(req.match_code).map((c) => ({ text: c, callback_data: `lc:${publicId}:${c}` }));
  await send(deps, chatId, T.loginConfirm(describeUserAgent(req.user_agent)), {
    inline_keyboard: [codes, [{ text: T.notMe, callback_data: `ld:${publicId}` }]],
  });
}

async function onCallback(cb: NonNullable<TgUpdate["callback_query"]>, deps: BotDeps) {
  const parts = (cb.data ?? "").split(":");
  const kind = parts[0];
  if (kind === "rq") return await onRequestButton(cb, deps);
  if (kind === "ra" || kind === "rr") return await onDecide(cb, kind === "ra", parts[1] ?? "", deps);
  const publicId = parts[1];
  if ((kind !== "lc" && kind !== "ld") || !publicId) return await deps.tg.answerCallback(cb.id);

  const req = await deps.store.findLoginByPublicId(publicId);
  if (!req || req.kind !== "device" || req.status !== "pending") {
    return await deps.tg.answerCallback(cb.id, T.loginExpired);
  }
  if (new Date(req.expires_at) <= deps.now()) {
    await deps.store.transitionLogin(req.id, "pending", "expired");
    return await deps.tg.answerCallback(cb.id, T.loginExpired);
  }
  // Only the Telegram user who opened the link may answer it.
  if (req.telegram_id !== cb.from.id) return await deps.tg.answerCallback(cb.id, T.loginTaken);

  const chatId = cb.from.id; // private chat: chat id equals user id
  if (kind === "lc" && req.match_code && timingSafeEqual(parts[2] ?? "", req.match_code)) {
    if (await deps.store.transitionLogin(req.id, "pending", "approved")) {
      await deps.tg.answerCallback(cb.id);
      return await send(deps, chatId, T.loginOk);
    }
    return await deps.tg.answerCallback(cb.id, T.loginExpired);
  }
  // Wrong code or "this is not me": the request is dead.
  await deps.store.transitionLogin(req.id, "pending", "denied");
  await deps.tg.answerCallback(cb.id);
  await send(deps, chatId, T.loginDenied);
}

/** Кнопка «Оставить заявку» (SPEC F-7b). */
async function onRequestButton(cb: NonNullable<TgUpdate["callback_query"]>, deps: BotDeps) {
  await deps.tg.answerCallback(cb.id);
  const chatId = cb.from.id;
  const profile = await deps.store.getProfileByTelegramId(cb.from.id);
  if (profile) return await sendWelcome(deps, chatId, profile, cb.from);
  await startRequest(cb.from, chatId, deps);
}

/** «Выдать доступ» / «Отказать»: только основатель и только один раз (SPEC F-7b). */
async function onDecide(cb: NonNullable<TgUpdate["callback_query"]>, approve: boolean, id: string, deps: BotDeps) {
  if (!deps.ownerIds.has(cb.from.id)) return await deps.tg.answerCallback(cb.id, T.ownerOnly);
  const req = id ? await deps.store.getRequest(id) : null;
  if (!req || req.status !== "pending") return await deps.tg.answerCallback(cb.id, T.requestDecided);

  if (!approve) {
    if (!(await deps.store.decideRequest(req.id, "rejected", cb.from.id, null))) return await deps.tg.answerCallback(cb.id, T.requestDecided);
    await deps.tg.answerCallback(cb.id, T.ownerRejected);
    return await send(deps, req.telegram_id, T.requestRejected);
  }

  if (await deps.store.getProfileByTelegramId(req.telegram_id)) {
    await deps.store.decideRequest(req.id, "approved", cb.from.id, null);
    return await deps.tg.answerCallback(cb.id, T.requestUserInside);
  }
  const code = await createOwnerInvite(deps, cb.from.id, `заявка ${req.tg_username ? `@${req.tg_username}` : req.telegram_id}`);
  if (!(await deps.store.decideRequest(req.id, "approved", cb.from.id, code))) return await deps.tg.answerCallback(cb.id, T.requestDecided);
  await deps.tg.answerCallback(cb.id);
  await send(deps, req.telegram_id, T.requestApproved(prettyCode(code)), { inline_keyboard: [[{ text: T.enterButton, url: inviteLink(deps, code) }]] });
  await send(deps, cb.from.id, T.ownerApproved(prettyCode(code), who(req)));
}

async function onNotifications(from: TgUser, chatId: number, on: boolean, deps: BotDeps) {
  const profile = await deps.store.getProfileByTelegramId(from.id);
  if (!profile) return await send(deps, chatId, T.inviteRequired);
  await deps.store.patchProfile(profile.id, { notifications: on });
  await send(deps, chatId, on ? T.resumed : T.stopped);
}
