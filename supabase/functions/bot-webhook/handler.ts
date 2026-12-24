// Telegram webhook (SPEC §9.1): /start with inv_<code>, demo and login_<public_id>, /login, the login confirmation by code,
// demo access (SPEC F-7a, F-7b, F-7c): a code typed by hand, applications the owner decides with buttons, /invite and /requests.
// Stage 5: the owner's commands (§4.13, F-60), /logout_all, /delete with a confirmation (F-52), /invite for a blogger
// sends the demo application link (owner's decision 27.11.2026: no personal invites from bloggers during the pilot).
// TODO(spec): SPEC §6 names grammY; this is a thin handler over the Bot API so the logic is testable without it.
import { codeChoices, describeUserAgent, isInviteCode, newInviteCode, normalizeTypedCode, prettyCode, timingSafeEqual } from "../_shared/auth.ts";
import { deleteAccount } from "../_shared/account.ts";
import { T, usd } from "../_shared/bot-texts.ts";
import { fail } from "../_shared/cors.ts";
import { issueLoginLink } from "../_shared/login.ts";
import { queueRun } from "../_shared/research-service.ts";
import type { AuthService, Store } from "../_shared/store.ts";
import { TelegramError } from "../_shared/telegram.ts";
import type { InlineKeyboard, Tg } from "../_shared/telegram.ts";
import type { AccessRequest, Profile, UserOverview } from "../_shared/types.ts";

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
  callback_query?: { id: string; from: TgUser; data?: string; message?: { message_id: number; text?: string } };
}

/** Код от основателя: один человек, 7 дней (SPEC F-7b, F-7c). */
const INVITE_DAYS = 7;
/** Не больше 5 попыток кода в час с одного аккаунта Telegram (SPEC F-7a). */
const CODE_TRIES = 5;
/** Не больше 3 заявок в сутки (SPEC F-7b). */
const REQUESTS_PER_DAY = 3;
/** Кнопка «Удалить навсегда» работает 10 минут после /delete. */
export const DELETE_CONFIRM_MIN = 10;
/** Кнопка «Отправить всем» работает 10 минут после /announce. */
export const ANNOUNCE_CONFIRM_MIN = 10;
/** Текст рассылки: превью с заголовком должно уместиться в сообщение Telegram (4096). */
export const ANNOUNCE_MAX = 3500;
/** «Once per preview» is kept this long: the fixed window must not end inside the 10 minutes the button works. */
export const ANNOUNCE_ONCE_SEC = 30 * 86_400;
/** /cap и /limit: разумные границы, чтобы опечатка не открыла бюджет. */
const CAP_MAX_USD = 1000;
const VOICE_MIN_SEC = 60;
const VOICE_MAX_SEC = 7200;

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
      return await send(deps, chatId, deps.ownerIds.has(m.from.id) ? `${T.help}\n\n${T.ownerHelp}` : T.help);
    case "stop":
    case "resume":
      return await onNotifications(m.from, chatId, cmd.cmd === "resume", deps);
    case "invite":
      return await onInvite(m.from, chatId, cmd.arg, deps);
    case "requests":
      return await onRequests(m.from, chatId, deps);
    case "logout_all":
      return await onLogoutAll(m.from, chatId, deps);
    case "delete":
      return await onDelete(m.from, chatId, deps);
    case "announce":
      return await onAnnounce(m.from, chatId, cmd.arg, deps);
    case "invite_new":
    case "users":
    case "stats":
    case "cap":
    case "limit":
    case "block":
    case "unblock":
    case "pause_all":
    case "resume_all":
    case "research":
      if (!deps.ownerIds.has(m.from.id)) return await send(deps, chatId, T.ownerOnly);
      return await onOwnerCommand(m.from, chatId, cmd.cmd, cmd.arg, deps);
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
  // F-4b: inside Telegram first (the Mini App signs in by itself), the one-time link for a browser below
  await send(deps, chatId, T.welcome(name), {
    inline_keyboard: [[{ text: T.openButton, web_app: { url: deps.appUrl } }], [{ text: T.openBrowserButton, url: link }]],
  });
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
async function createOwnerInvite(deps: BotDeps, ownerTelegramId: number, note: string | null, uses = 1, days = INVITE_DAYS): Promise<string> {
  const owner = await deps.store.getProfileByTelegramId(ownerTelegramId);
  const expires = new Date(deps.now().getTime() + days * 86400_000).toISOString();
  for (let attempt = 0; ; attempt++) {
    const code = newInviteCode();
    try {
      await deps.store.createInvite({ code, created_by: owner?.id ?? null, max_uses: uses, expires_at: expires, note: note ? note.slice(0, 200) : null });
      return code;
    } catch (e) {
      if (attempt >= 4) throw e;
    }
  }
}

const shareUrl = (link: string, text: string) => `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;

async function onInvite(from: TgUser, chatId: number, arg: string, deps: BotDeps) {
  if (!deps.ownerIds.has(from.id)) {
    // Pilot: a blogger passes on the application link, the owner decides (F-7, owner's decision 27.11.2026).
    if (!(await deps.store.getProfileByTelegramId(from.id))) return await send(deps, chatId, T.inviteRequired);
    const demo = `https://t.me/${deps.botUsername}?start=demo`;
    return await send(deps, chatId, T.inviteFriend, { inline_keyboard: [[{ text: T.shareButton, url: shareUrl(demo, T.inviteFriendShare) }]] });
  }
  await sendOwnerInvite(deps, from.id, chatId, arg || null, 1, INVITE_DAYS);
}

async function sendOwnerInvite(deps: BotDeps, ownerId: number, chatId: number, note: string | null, uses: number, days: number) {
  const code = await createOwnerInvite(deps, ownerId, note, uses, days);
  const link = inviteLink(deps, code);
  await send(deps, chatId, T.inviteCreated(prettyCode(code), link, note, uses, days), {
    inline_keyboard: [[{ text: T.shareButton, url: shareUrl(link, T.inviteShareText) }]],
  });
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
  await send(deps, chatId, T.loginLink, {
    inline_keyboard: [[{ text: T.loginButton, url: link }], [{ text: T.openTelegramButton, web_app: { url: deps.appUrl } }]],
  });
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
  if (kind === "dl") return await onDeleteConfirm(cb, Number(parts[1]), deps);
  if (kind === "an") return await onAnnounceConfirm(cb, Number(parts[1]), deps);
  if (kind === "ax") {
    await deps.tg.answerCallback(cb.id);
    if (!deps.ownerIds.has(cb.from.id)) return;
    return await send(deps, cb.from.id, T.announceCancelled);
  }
  if (kind === "dn") {
    await deps.tg.answerCallback(cb.id);
    return await send(deps, cb.from.id, T.deleteCancelled);
  }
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

// --- /logout_all, /delete (SPEC F-6, F-52) ------------------------------------------------------------

async function onLogoutAll(from: TgUser, chatId: number, deps: BotDeps) {
  if (!(await deps.store.getProfileByTelegramId(from.id))) return await send(deps, chatId, T.inviteRequired);
  await deps.auth.signOutAll(from.id);
  await send(deps, chatId, T.loggedOutAll);
}

async function onDelete(from: TgUser, chatId: number, deps: BotDeps) {
  if (!(await deps.store.getProfileByTelegramId(from.id))) return await send(deps, chatId, T.inviteRequired);
  const minute = Math.floor(deps.now().getTime() / 60_000);
  await send(deps, chatId, T.deleteAsk, {
    inline_keyboard: [[{ text: T.deleteYes, callback_data: `dl:${minute}` }, { text: T.deleteNo, callback_data: "dn" }]],
  });
}

/** «Удалить навсегда»: only the person themselves, only within DELETE_CONFIRM_MIN of /delete. */
async function onDeleteConfirm(cb: NonNullable<TgUpdate["callback_query"]>, minute: number, deps: BotDeps) {
  await deps.tg.answerCallback(cb.id);
  const chatId = cb.from.id;
  const age = deps.now().getTime() / 60_000 - minute;
  if (!Number.isFinite(minute) || age < 0 || age > DELETE_CONFIRM_MIN) return await send(deps, chatId, T.deleteExpired);
  const profile = await deps.store.getProfileByTelegramId(cb.from.id);
  if (!profile) return await send(deps, chatId, T.deleteGone);
  await deleteAccount(deps.store, deps.auth, profile);
  await send(deps, chatId, T.deleteDone);
}

// --- /announce (F-60): one message to every blogger, e.g. the privacy policy changed ---------------------

async function onAnnounce(from: TgUser, chatId: number, text: string, deps: BotDeps) {
  if (!deps.ownerIds.has(from.id)) return await send(deps, chatId, T.ownerOnly);
  if (!text || [...text].length > ANNOUNCE_MAX) return await send(deps, chatId, T.announceUsage);
  const minute = Math.floor(deps.now().getTime() / 60_000);
  await send(deps, chatId, T.announceAsk(text), {
    inline_keyboard: [[{ text: T.announceYes, callback_data: `an:${minute}` }, { text: T.announceNo, callback_data: "ax" }]],
  });
}

/**
 * «Отправить всем»: the founder only, within ANNOUNCE_CONFIRM_MIN; the text is the preview's after its first empty line,
 * so the callback carries no text. Once per preview message. Sent one by one to active bloggers who have not blocked the
 * bot, /stop or not (a service message, like the policy change); a 403 marks the blogger (F-53).
 */
async function onAnnounceConfirm(cb: NonNullable<TgUpdate["callback_query"]>, minute: number, deps: BotDeps) {
  if (!deps.ownerIds.has(cb.from.id)) return await deps.tg.answerCallback(cb.id, T.ownerOnly);
  await deps.tg.answerCallback(cb.id);
  const chatId = cb.from.id;
  const age = deps.now().getTime() / 60_000 - minute;
  const preview = cb.message?.text ?? "";
  const cut = preview.indexOf("\n\n");
  const text = cut >= 0 ? preview.slice(cut + 2).trim() : "";
  if (!Number.isFinite(minute) || age < 0 || age > ANNOUNCE_CONFIRM_MIN || !text || !cb.message) {
    return await send(deps, chatId, T.announceExpired);
  }
  if (!(await deps.store.rateLimitHit(`announce:${cb.message.message_id}`, 1, ANNOUNCE_ONCE_SEC))) return;
  let sent = 0;
  let failed = 0;
  for (const r of await deps.store.announceRecipients()) {
    try {
      await deps.tg.sendMessage(r.telegram_id, text);
      sent++;
    } catch (e) {
      failed++;
      if (e instanceof TelegramError && e.isBlocked) await deps.store.patchProfile(r.id, { bot_blocked: true });
      else console.error("announce", r.telegram_id, e);
    }
  }
  await send(deps, chatId, T.announceDone(sent, failed));
}

// --- the owner's commands (SPEC §4.13, F-60) ---------------------------------------------------------

const userName = (u: Pick<UserOverview, "display_name" | "first_name" | "tg_username" | "telegram_id">) =>
  `${u.display_name ?? u.first_name ?? "Без имени"}${u.tg_username ? ` (@${u.tg_username})` : ""}`;

/** A user by the Telegram id from /users or by @username. */
async function findUser(deps: BotDeps, arg: string): Promise<UserOverview | null> {
  const q = arg.trim().replace(/^@/, "").toLowerCase();
  if (!q) return null;
  return (await deps.store.ownerUsers()).find((u) => String(u.telegram_id) === q || u.tg_username?.toLowerCase() === q) ?? null;
}

const pct = (spent: number, cap: number) => (cap > 0 ? Math.round((spent / cap) * 100) : 100);

async function onOwnerCommand(from: TgUser, chatId: number, cmd: string, arg: string, deps: BotDeps) {
  const now = deps.now();
  switch (cmd) {
    case "invite_new": {
      const m = /^(\d+)\s+(\d+)(?:\s+(.+))?$/s.exec(arg);
      const uses = m ? Number(m[1]) : NaN;
      const days = m ? Number(m[2]) : NaN;
      if (!(uses >= 1 && uses <= 50 && days >= 1 && days <= 90)) return await send(deps, chatId, T.inviteNewUsage);
      return await sendOwnerInvite(deps, from.id, chatId, m![3]?.trim() || null, uses, days);
    }
    case "users": {
      const owner = await deps.store.getProfileByTelegramId(from.id);
      const tz = owner?.timezone ?? "Asia/Bishkek";
      const fmt = new Intl.DateTimeFormat("ru-RU", { timeZone: tz, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      const users = await deps.store.ownerUsers();
      const lines = users.slice(0, 50).map((u, i) =>
        T.userLine(
          i + 1, userName(u), u.telegram_id,
          `${u.is_owner ? T.tagOwner : ""}${u.status === "blocked" ? T.tagBlocked : ""}`,
          u.last_seen_at ? fmt.format(new Date(u.last_seen_at)) : T.never,
          Math.round(u.voice_seconds_7d / 60), usd(u.spend_month_usd),
        )
      );
      return await send(deps, chatId, [T.usersHead(users.length), ...lines].join("\n\n"));
    }
    case "stats": {
      const [settings, spent, byKind] = await Promise.all([deps.store.getSettings(), deps.store.monthSpendUsd(), deps.store.monthSpendByKind()]);
      const month = new Intl.DateTimeFormat("ru-RU", { month: "long", timeZone: "UTC" }).format(now);
      const head = T.stats(month, usd(spent), usd(settings.monthly_cap_usd), pct(spent, settings.monthly_cap_usd), usd(Math.max(0, settings.monthly_cap_usd - spent)));
      const rows = byKind.filter((k) => k.usd > 0).map((k) => `${T.kind[k.kind] ?? k.kind}: ${usd(k.usd)}`);
      return await send(deps, chatId, [head, rows.length ? rows.join("\n") : T.statsNone, settings.paused ? T.statsPaused : T.statsRunning].join("\n\n"));
    }
    case "cap": {
      const cap = Number(arg.replace(",", "."));
      if (!arg || !Number.isFinite(cap) || cap < 0 || cap > CAP_MAX_USD) return await send(deps, chatId, T.capUsage);
      const value = Math.round(cap * 100) / 100;
      await deps.store.setSetting("monthly_cap_usd", value);
      const spent = await deps.store.monthSpendUsd();
      return await send(deps, chatId, T.capSet(usd(value), usd(spent), pct(spent, value)));
    }
    case "limit": {
      const sec = Number(arg);
      if (!Number.isInteger(sec) || sec < VOICE_MIN_SEC || sec > VOICE_MAX_SEC) return await send(deps, chatId, T.limitUsage);
      await deps.store.setSetting("daily_voice_seconds", sec);
      return await send(deps, chatId, T.limitSet(sec));
    }
    case "pause_all":
    case "resume_all": {
      const paused = cmd === "pause_all";
      await deps.store.setSetting("paused", paused);
      return await send(deps, chatId, paused ? T.paused : T.resumedAll);
    }
    case "block":
    case "unblock":
    case "research": {
      if (!arg) return await send(deps, chatId, T.userUsage(cmd));
      const u = await findUser(deps, arg);
      if (!u) return await send(deps, chatId, T.userNotFound);
      const who = userName(u);
      if (cmd === "block") {
        if (u.is_owner || deps.ownerIds.has(u.telegram_id)) return await send(deps, chatId, T.ownerNotBlockable);
        await deps.store.patchProfile(u.id, { status: "blocked" });
        await deps.auth.signOutAll(u.telegram_id);
        return await send(deps, chatId, T.blockedUser(who));
      }
      if (cmd === "unblock") {
        await deps.store.patchProfile(u.id, { status: "active" });
        return await send(deps, chatId, T.unblockedUser(who));
      }
      // jobs-tick steps a queued run within a minute; the owner's run skips the blogger's daily limit (F-45a).
      const r = await queueRun(deps.store, u.id, "manual", now, { force: true });
      if (r.ok) return await send(deps, chatId, T.researchQueued(who));
      if (r.code === "no_competitors") return await send(deps, chatId, T.researchNoCompetitors(who));
      if (r.code === "running") return await send(deps, chatId, T.researchRunning(who));
      return await send(deps, chatId, T.researchStopped);
    }
  }
}
