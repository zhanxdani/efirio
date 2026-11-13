// Telegram webhook (SPEC §9.1): /start with inv_<code> and login_<public_id>, /login, the login confirmation by code.
// Owner commands, /invite, /logout_all, /delete and the digest belong to later stages.
// TODO(spec): SPEC §6 names grammY; this is a thin handler over the Bot API so the logic is testable without it.
import { codeChoices, describeUserAgent, isInviteCode, timingSafeEqual } from "../_shared/auth.ts";
import { T } from "../_shared/bot-texts.ts";
import { fail } from "../_shared/cors.ts";
import { issueLoginLink } from "../_shared/login.ts";
import type { AuthService, Store } from "../_shared/store.ts";
import { TelegramError } from "../_shared/telegram.ts";
import type { InlineKeyboard, Tg } from "../_shared/telegram.ts";
import type { Profile } from "../_shared/types.ts";

export interface BotDeps {
  store: Store;
  auth: AuthService;
  tg: Tg;
  ownerIds: Set<number>;
  appUrl: string;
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
  if (!cmd) {
    await send(deps, chatId, T.help);
    return;
  }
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

async function onStart(from: TgUser, chatId: number, payload: string, deps: BotDeps) {
  if (payload.startsWith("login_")) return await onLoginStart(from, chatId, payload.slice("login_".length), deps);

  const existing = await deps.store.getProfileByTelegramId(from.id);
  if (existing) {
    if (existing.status === "blocked") return await send(deps, chatId, T.blocked);
    await deps.store.patchProfile(existing.id, { bot_blocked: false, tg_username: from.username ?? null });
    return await sendWelcome(deps, chatId, existing, from);
  }

  const isOwner = deps.ownerIds.has(from.id);
  if (!payload.startsWith("inv_")) {
    // TODO(spec): owners (OWNER_TELEGRAM_IDS) may enter without an invite: someone has to create the first invites.
    return isOwner ? await register(from, chatId, null, null, deps) : await send(deps, chatId, T.inviteRequired);
  }
  const code = payload.slice("inv_".length).toUpperCase();
  if (isOwner) return await register(from, chatId, null, null, deps);
  if (!isInviteCode(code)) return await send(deps, chatId, T.inviteRequired);

  const redeemed = await deps.store.redeemInvite(code);
  if (redeemed.result === "ok") {
    try {
      return await register(from, chatId, code, redeemed.created_by, deps);
    } catch (e) {
      await deps.store.refundInvite(code); // the invite must not burn on a failed registration
      throw e;
    }
  }
  await send(deps, chatId, redeemed.result === "used_up" ? T.inviteUsedUp : T.inviteRequired);
}

async function register(from: TgUser, chatId: number, inviteCode: string | null, invitedBy: string | null, deps: BotDeps) {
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

async function onNotifications(from: TgUser, chatId: number, on: boolean, deps: BotDeps) {
  const profile = await deps.store.getProfileByTelegramId(from.id);
  if (!profile) return await send(deps, chatId, T.inviteRequired);
  await deps.store.patchProfile(profile.id, { notifications: on });
  await send(deps, chatId, on ? T.resumed : T.stopped);
}
