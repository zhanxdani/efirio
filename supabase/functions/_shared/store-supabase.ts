// Store on Supabase (service_role). Not exercised by the local tests (no Supabase stack without Docker):
// it needs a real project. Its SQL-side counterparts are covered by pgTAP (redeem_invite, rate_limit_hit, ...).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { Store } from "./store.ts";
import type {
  InviteResult,
  LoginRequest,
  LoginStatus,
  MessageRow,
  NewLoginRequest,
  NewMessage,
  NewProfile,
  Prices,
  Profile,
  Settings,
  TtsRow,
  UsageEvent,
  Voice,
} from "./types.ts";

const PROFILE_COLUMNS =
  "id, telegram_id, tg_username, first_name, display_name, assistant_name, voice_key, tone, accent, niche, blog_tone, timezone, notifications, is_owner, status, bot_blocked";
const LOGIN_COLUMNS = "id, kind, public_id, secret_hash, match_code, user_agent, telegram_id, status, expires_at";

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

export function supabaseStore(db: SupabaseClient): Store {
  return {
    async getProfileByTelegramId(telegramId) {
      const res = await db.from("profiles").select(PROFILE_COLUMNS).eq("telegram_id", telegramId).maybeSingle();
      return must(res, "getProfileByTelegramId") as Profile | null;
    },
    async getProfileById(id) {
      const res = await db.from("profiles").select(PROFILE_COLUMNS).eq("id", id).maybeSingle();
      return must(res, "getProfileById") as Profile | null;
    },
    async createProfile(p: NewProfile) {
      const res = await db.from("profiles").insert(p).select(PROFILE_COLUMNS).single();
      return must(res, "createProfile") as Profile;
    },
    async patchProfile(id, patch) {
      const { error } = await db.from("profiles").update(patch).eq("id", id);
      if (error) throw new Error(`patchProfile: ${error.message}`);
    },

    async redeemInvite(code) {
      const res = await db.rpc("redeem_invite", { p_code: code });
      return must(res, "redeem_invite") as InviteResult;
    },
    async refundInvite(code) {
      const { data } = await db.from("invites").select("used_count").eq("code", code).maybeSingle();
      if (data && data.used_count > 0) await db.from("invites").update({ used_count: data.used_count - 1 }).eq("code", code);
    },

    async createLoginRequest(r: NewLoginRequest) {
      const res = await db.from("login_requests").insert(r).select(LOGIN_COLUMNS).single();
      return must(res, "createLoginRequest") as LoginRequest;
    },
    async findLoginByPublicId(publicId) {
      const res = await db.from("login_requests").select(LOGIN_COLUMNS).eq("public_id", publicId).maybeSingle();
      return must(res, "findLoginByPublicId") as LoginRequest | null;
    },
    async findLoginBySecretHash(hash) {
      const res = await db.from("login_requests").select(LOGIN_COLUMNS).eq("secret_hash", hash).limit(1).maybeSingle();
      return must(res, "findLoginBySecretHash") as LoginRequest | null;
    },
    async transitionLogin(id, from: LoginStatus, to: LoginStatus, patch) {
      const { data, error } = await db.from("login_requests").update({ status: to, ...(patch ?? {}) })
        .eq("id", id).eq("status", from).select("id");
      if (error) throw new Error(`transitionLogin: ${error.message}`);
      return (data ?? []).length === 1;
    },
    async bindLoginTelegram(id, telegramId) {
      const { data, error } = await db.from("login_requests").update({ telegram_id: telegramId })
        .eq("id", id).is("telegram_id", null).select("id");
      if (error) throw new Error(`bindLoginTelegram: ${error.message}`);
      return (data ?? []).length === 1;
    },

    async rateLimitHit(key, max, windowSec) {
      const res = await db.rpc("rate_limit_hit", { p_key: key, p_max: max, p_window_sec: windowSec });
      return must(res, "rate_limit_hit") as boolean;
    },

    async getSettings(): Promise<Settings> {
      const res = await db.from("app_settings").select("key, value");
      const rows = must(res, "getSettings") as { key: string; value: unknown }[];
      const m = new Map(rows.map((r) => [r.key, r.value]));
      const n = (k: string, d: number) => (typeof m.get(k) === "number" ? (m.get(k) as number) : d);
      return {
        monthly_cap_usd: n("monthly_cap_usd", 30),
        daily_voice_seconds: n("daily_voice_seconds", 360),
        daily_text_messages: n("daily_text_messages", 100),
        daily_script_jobs: n("daily_script_jobs", 10),
        paused: m.get("paused") === true,
        prices: (m.get("prices") ?? {}) as Prices,
        voices: (m.get("voices") ?? {}) as Record<string, Voice>,
      };
    },
    async monthSpendUsd() {
      const res = await db.rpc("month_spend_usd");
      return Number(must(res, "month_spend_usd"));
    },
    async voiceSecondsToday(userId) {
      const res = await db.rpc("voice_seconds_today", { uid: userId });
      return Number(must(res, "voice_seconds_today"));
    },
    async textMessagesToday(userId, _timezone) {
      const res = await db.rpc("text_messages_today", { uid: userId });
      return Number(must(res, "text_messages_today"));
    },
    async addUsage(e: UsageEvent) {
      const { error } = await db.from("usage_events").insert(e);
      if (error) throw new Error(`addUsage: ${error.message}`);
    },

    async recentMessages(userId, limit) {
      const res = await db.from("messages").select("id, role, text").eq("user_id", userId)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
      const rows = must(res, "recentMessages") as MessageRow[];
      return rows.reverse();
    },
    async memoryFacts(userId) {
      const res = await db.from("memory_facts").select("text").eq("user_id", userId).order("id");
      return (must(res, "memoryFacts") as { text: string }[]).map((r) => r.text);
    },
    async insertMessage(m: NewMessage) {
      const res = await db.from("messages").insert(m).select("id").single();
      return (must(res, "insertMessage") as { id: number }).id;
    },

    async enqueueTts(row) {
      const res = await db.from("tts_queue").insert(row).select("id").single();
      return (must(res, "enqueueTts") as { id: string }).id;
    },
    async takeTts(id, userId) {
      // delete ... returning: one request can take a row only once.
      const res = await db.from("tts_queue").delete().eq("id", id).eq("user_id", userId)
        .select("id, user_id, text, voice_key, expires_at");
      const rows = must(res, "takeTts") as TtsRow[];
      return rows[0] ?? null;
    },
  };
}
