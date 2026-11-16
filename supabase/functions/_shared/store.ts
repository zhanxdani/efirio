// Data access used by the functions. The Supabase-backed implementation is in store-supabase.ts; tests use
// the in-memory one in testing.ts, so the logic runs without a database (Docker is not available on the dev Mac).
import type {
  InviteResult,
  LoginRequest,
  LoginStatus,
  MessageRow,
  NewLoginRequest,
  NewMessage,
  NewProfile,
  Profile,
  Session,
  Settings,
  TtsRow,
  UsageEvent,
} from "./types.ts";

export interface Store {
  getProfileByTelegramId(telegramId: number): Promise<Profile | null>;
  getProfileById(id: string): Promise<Profile | null>;
  createProfile(p: NewProfile): Promise<Profile>;
  patchProfile(id: string, patch: Partial<Pick<Profile, "notifications" | "bot_blocked" | "is_owner" | "first_name" | "tg_username">> & { last_seen_at?: string }): Promise<void>;

  redeemInvite(code: string): Promise<InviteResult>;
  refundInvite(code: string): Promise<void>;

  createLoginRequest(r: NewLoginRequest): Promise<LoginRequest>;
  findLoginByPublicId(publicId: string): Promise<LoginRequest | null>;
  findLoginBySecretHash(hash: string): Promise<LoginRequest | null>;
  /** Atomic compare-and-set on status: true when this call made the change. */
  transitionLogin(id: string, from: LoginStatus, to: LoginStatus, patch?: { telegram_id?: number }): Promise<boolean>;
  bindLoginTelegram(id: string, telegramId: number): Promise<boolean>;

  rateLimitHit(key: string, max: number, windowSec: number): Promise<boolean>;

  getSettings(): Promise<Settings>;
  monthSpendUsd(): Promise<number>;
  voiceSecondsToday(userId: string): Promise<number>;
  textMessagesToday(userId: string, timezone: string): Promise<number>;
  addUsage(e: UsageEvent): Promise<void>;

  recentMessages(userId: string, limit: number): Promise<MessageRow[]>;
  memoryFacts(userId: string): Promise<string[]>;
  insertMessage(m: NewMessage): Promise<number>;

  /** Queues one sentence for synthesis (SPEC §9.4): the tts function speaks only what is queued here. */
  enqueueTts(row: { user_id: string; text: string; voice_key: string }): Promise<string>;
  /** Removes and returns the row if it belongs to this user (expired rows are returned too: the caller decides). */
  takeTts(id: string, userId: string): Promise<TtsRow | null>;
}

/** Auth users and sessions (SPEC §9.2): service address tg_<id>@users.invalid and a derived password. */
export interface AuthService {
  /** Creates the auth user if it does not exist; returns its id. */
  ensureUser(telegramId: number): Promise<string>;
  /** Signs in as that user and returns a session. */
  signIn(telegramId: number): Promise<Session>;
}
