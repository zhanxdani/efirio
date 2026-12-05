// Data access used by the functions. The Supabase-backed implementation is in store-supabase.ts; tests use
// the in-memory one in testing.ts, so the logic runs without a database (Docker is not available on the dev Mac).
import type {
  AccessRequest,
  FoodRow,
  InviteResult,
  NewInvite,
  LoginRequest,
  LoginStatus,
  MemoryFact,
  MessageRow,
  DaySummary,
  NewLoginRequest,
  NewFood,
  NewMessage,
  NewProfile,
  NutritionRow,
  OwnerSetting,
  Profile,
  Session,
  Settings,
  TtsRow,
  UsageEvent,
  UserOverview,
  WeightRow,
} from "./types.ts";

import type { ContentStore } from "./content-store.ts";
import type { ResearchStore } from "./research-store.ts";

export interface Store extends ContentStore, ResearchStore {
  getProfileByTelegramId(telegramId: number): Promise<Profile | null>;
  getProfileById(id: string): Promise<Profile | null>;
  createProfile(p: NewProfile): Promise<Profile>;
  patchProfile(id: string, patch: ProfilePatch): Promise<void>;

  redeemInvite(code: string): Promise<InviteResult>;
  refundInvite(code: string): Promise<void>;
  createInvite(i: NewInvite): Promise<void>;
  /** Привязывает код к аккаунту, который по нему вошёл (SPEC F-1). */
  bindInvite(code: string, profileId: string): Promise<void>;

  // Заявки в демо (SPEC F-7b).
  openRequest(telegramId: number): Promise<AccessRequest | null>;
  getRequest(id: string): Promise<AccessRequest | null>;
  pendingRequests(limit: number): Promise<AccessRequest[]>;
  createRequest(r: { telegram_id: number; tg_username: string | null; first_name: string | null }): Promise<AccessRequest>;
  /** asked → pending с текстом; null, если открытой заявки в статусе asked нет. */
  submitRequest(id: string, about: string): Promise<AccessRequest | null>;
  /** pending → approved/rejected одной командой; null, если заявку уже решили. */
  decideRequest(id: string, status: "approved" | "rejected", decidedBy: number, inviteCode: string | null): Promise<AccessRequest | null>;

  createLoginRequest(r: NewLoginRequest): Promise<LoginRequest>;
  /** /delete: rows keyed by the Telegram id, outside the profile cascade (access_requests, login_requests). */
  forgetTelegram(telegramId: number): Promise<void>;
  findLoginByPublicId(publicId: string): Promise<LoginRequest | null>;
  findLoginBySecretHash(hash: string): Promise<LoginRequest | null>;
  /** Atomic compare-and-set on status: true when this call made the change. */
  transitionLogin(id: string, from: LoginStatus, to: LoginStatus, patch?: { telegram_id?: number }): Promise<boolean>;
  bindLoginTelegram(id: string, telegramId: number): Promise<boolean>;

  rateLimitHit(key: string, max: number, windowSec: number): Promise<boolean>;

  getSettings(): Promise<Settings>;
  /** /cap, /limit, /pause_all, /resume_all (F-58, F-59, F-60). */
  setSetting(key: OwnerSetting, value: number | boolean): Promise<void>;
  /** /users: every profile with its voice for 7 days and its spend this month (owner_users(), F-60). */
  ownerUsers(): Promise<UserOverview[]>;
  /** /stats: this month's spend by usage kind, largest first (month_spend_by_kind()). */
  monthSpendByKind(): Promise<{ kind: string; usd: number }[]>;
  monthSpendUsd(): Promise<number>;
  voiceSecondsToday(userId: string): Promise<number>;
  /** Seconds read aloud in the studio today (stt rows with units.shoot, shoot_seconds_today()). */
  shootSecondsToday(userId: string): Promise<number>;
  textMessagesToday(userId: string, timezone: string): Promise<number>;
  addUsage(e: UsageEvent): Promise<void>;

  recentMessages(userId: string, limit: number): Promise<MessageRow[]>;
  /** The blogger's messages with created_at in [fromIso, toIso), oldest first, the last `limit` of them. */
  messagesBetween(userId: string, fromIso: string, toIso: string, limit: number): Promise<MessageRow[]>;

  // Memory (F-54, F-54a). Facts only on the blogger's request; summaries are written at night by jobs-tick.
  /** Facts in the order they were added. */
  memoryFacts(userId: string): Promise<MemoryFact[]>;
  /** A repeat (case and edge spaces ignored) is "duplicate"; the 51st fact (trigger, 23514) is "full". */
  addMemoryFact(userId: string, text: string): Promise<"added" | "duplicate" | "full">;
  deleteMemoryFact(userId: string, id: number): Promise<boolean>;
  /** Summaries with day >= sinceDay, newest first. */
  daySummaries(userId: string, sinceDay: string, limit: number): Promise<DaySummary[]>;
  hasDaySummary(userId: string, day: string): Promise<boolean>;
  /** One per day: a second save for the same day changes nothing. */
  saveDaySummary(userId: string, day: string, text: string): Promise<void>;
  deleteDaySummary(userId: string, id: number): Promise<boolean>;
  /** Active profiles seen since sinceIso: who may need last night's summary. */
  summaryCandidates(sinceIso: string): Promise<{ id: string; timezone: string }[]>;
  /** /announce: active profiles that have not blocked the bot (sent regardless of /stop). */
  announceRecipients(): Promise<{ id: string; telegram_id: number }[]>;
  insertMessage(m: NewMessage): Promise<number>;

  /** Queues one sentence for synthesis (SPEC §9.4): the tts function speaks only what is queued here. */
  enqueueTts(row: { user_id: string; text: string; voice_key: string }): Promise<string>;
  /** Removes and returns the row if it belongs to this user (expired rows are returned too: the caller decides). */
  takeTts(id: string, userId: string): Promise<TtsRow | null>;

  // Ration (SPEC §4.6). The norm and every sum are computed on the server; the client only reads under RLS.
  getNutrition(userId: string): Promise<NutritionRow | null>;
  /** Insert or replace the whole row. */
  saveNutrition(userId: string, row: NutritionRow): Promise<void>;
  /** Today's entries (not deleted), oldest first. */
  foodForDay(userId: string, day: string): Promise<FoodRow[]>;
  addFood(rows: NewFood[]): Promise<FoodRow[]>;
  /** Marks the latest not-deleted entry of that day deleted and returns it. */
  undoLastFood(userId: string, day: string): Promise<FoodRow | null>;
  /** Marks one own entry deleted; false when there is no such live entry. */
  deleteFood(userId: string, id: number): Promise<boolean>;
  saveWeight(userId: string, day: string, kg: number): Promise<void>;
  /** Weights from `sinceDay` on, oldest first. */
  weightSince(userId: string, sinceDay: string): Promise<WeightRow[]>;
}

/** Profile fields the server may change (the content ones come from update_profile, §7.3). */
export type ProfilePatch =
  & Partial<Pick<Profile, "notifications" | "bot_blocked" | "is_owner" | "status" | "first_name" | "tg_username" | "display_name" | "assistant_name" | "niche" | "blog_tone" | "digest_time">>
  & { last_seen_at?: string };

/** Auth users and sessions (SPEC §9.2): service address tg_<id>@users.invalid and a derived password. */
export interface AuthService {
  /** Creates the auth user if it does not exist; returns its id. */
  ensureUser(telegramId: number): Promise<string>;
  /** Signs in as that user and returns a session. */
  signIn(telegramId: number): Promise<Session>;
  /** /logout_all and /block: revokes every session of the user (F-6). */
  signOutAll(telegramId: number): Promise<void>;
  /**
   * /delete and the settings button (F-52, N-8): the user's photos of places, then the auth user; the profile and
   * every row of the user go by cascade (§10.7), usage_events stay without the user for the spend.
   */
  deleteUser(userId: string): Promise<void>;
}
