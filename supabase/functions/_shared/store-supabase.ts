// Store on Supabase (service_role). Not exercised by the local tests (no Supabase stack without Docker):
// it needs a real project. Its SQL-side counterparts are covered by pgTAP (redeem_invite, rate_limit_hit, ...).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import type { Store } from "./store.ts";
import { supabaseContentStore } from "./content-store.ts";
import { supabaseResearchStore } from "./research-store.ts";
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
  Prices,
  Profile,
  Settings,
  TtsRow,
  UsageEvent,
  UserOverview,
  Voice,
  WeightRow,
} from "./types.ts";

const PROFILE_COLUMNS =
  "id, telegram_id, tg_username, first_name, display_name, assistant_name, voice_key, tone, accent, niche, blog_tone, ig_username, timezone, digest_time, digest_sent_on, notifications, is_owner, status, bot_blocked";
const NUTRITION_COLUMNS = "sex, birth_year, height_cm, weight_kg, activity, goal_weight_kg, goal_date, daily_kcal, coaching";
const FOOD_COLUMNS = "id, name, qty, unit, kcal, source, created_at";
const REQUEST_COLUMNS = "id, telegram_id, tg_username, first_name, about, status, invite_code, created_at";
const LOGIN_COLUMNS = "id, kind, public_id, secret_hash, match_code, user_agent, telegram_id, status, expires_at";

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

export function supabaseStore(db: SupabaseClient): Store {
  return {
    ...supabaseContentStore(db),
    ...supabaseResearchStore(db),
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
    async createInvite(i: NewInvite) {
      must(await db.from("invites").insert(i), "createInvite");
    },
    async bindInvite(code, profileId) {
      must(await db.from("invites").update({ used_by: profileId, used_at: new Date().toISOString() }).eq("code", code).is("used_by", null), "bindInvite");
    },

    async openRequest(telegramId) {
      const res = await db.from("access_requests").select(REQUEST_COLUMNS).eq("telegram_id", telegramId).in("status", ["asked", "pending"]).maybeSingle();
      return must(res, "openRequest") as AccessRequest | null;
    },
    async getRequest(id) {
      const res = await db.from("access_requests").select(REQUEST_COLUMNS).eq("id", id).maybeSingle();
      return must(res, "getRequest") as AccessRequest | null;
    },
    async pendingRequests(limit) {
      const res = await db.from("access_requests").select(REQUEST_COLUMNS).eq("status", "pending").order("created_at").limit(limit);
      return (must(res, "pendingRequests") ?? []) as AccessRequest[];
    },
    async createRequest(r) {
      const res = await db.from("access_requests").insert(r).select(REQUEST_COLUMNS).single();
      return must(res, "createRequest") as AccessRequest;
    },
    async submitRequest(id, about) {
      const res = await db.from("access_requests").update({ about, status: "pending" }).eq("id", id).eq("status", "asked").select(REQUEST_COLUMNS).maybeSingle();
      return must(res, "submitRequest") as AccessRequest | null;
    },
    async decideRequest(id, status, decidedBy, inviteCode) {
      const res = await db.from("access_requests")
        .update({ status, decided_by: decidedBy, decided_at: new Date().toISOString(), invite_code: inviteCode })
        .eq("id", id).eq("status", "pending").select(REQUEST_COLUMNS).maybeSingle();
      return must(res, "decideRequest") as AccessRequest | null;
    },

    async createLoginRequest(r: NewLoginRequest) {
      const res = await db.from("login_requests").insert(r).select(LOGIN_COLUMNS).single();
      return must(res, "createLoginRequest") as LoginRequest;
    },
    async forgetTelegram(telegramId) {
      const a = await db.from("access_requests").delete().eq("telegram_id", telegramId);
      if (a.error) throw new Error(`forgetTelegram: ${a.error.message}`);
      const l = await db.from("login_requests").delete().eq("telegram_id", telegramId);
      if (l.error) throw new Error(`forgetTelegram: ${l.error.message}`);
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
        daily_shoot_seconds: n("daily_shoot_seconds", 1200),
        daily_text_messages: n("daily_text_messages", 100),
        daily_script_jobs: n("daily_script_jobs", 10),
        paused: m.get("paused") === true,
        prices: (m.get("prices") ?? {}) as Prices,
        voices: (m.get("voices") ?? {}) as Record<string, Voice>,
      };
    },
    async setSetting(key: OwnerSetting, value: number | boolean) {
      const { error } = await db.from("app_settings").upsert({ key, value, updated_at: new Date().toISOString() });
      if (error) throw new Error(`setSetting: ${error.message}`);
    },
    async ownerUsers() {
      const res = await db.rpc("owner_users");
      return (must(res, "owner_users") as UserOverview[]).map((u) => ({
        ...u, voice_seconds_7d: Number(u.voice_seconds_7d), spend_month_usd: Number(u.spend_month_usd),
      }));
    },
    async monthSpendByKind() {
      const res = await db.rpc("month_spend_by_kind");
      return (must(res, "month_spend_by_kind") as { kind: string; usd: number | string }[]).map((r) => ({ kind: r.kind, usd: Number(r.usd) }));
    },
    async monthSpendUsd() {
      const res = await db.rpc("month_spend_usd");
      return Number(must(res, "month_spend_usd"));
    },
    async voiceSecondsToday(userId) {
      const res = await db.rpc("voice_seconds_today", { uid: userId });
      return Number(must(res, "voice_seconds_today"));
    },
    async shootSecondsToday(userId) {
      const res = await db.rpc("shoot_seconds_today", { uid: userId });
      return Number(must(res, "shoot_seconds_today"));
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
      const res = await db.from("messages").select("id, role, text, created_at").eq("user_id", userId)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
      const rows = must(res, "recentMessages") as MessageRow[];
      return rows.reverse();
    },
    async messagesBetween(userId, fromIso, toIso, limit) {
      const res = await db.from("messages").select("id, role, text, created_at").eq("user_id", userId)
        .gte("created_at", fromIso).lt("created_at", toIso)
        .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit);
      return (must(res, "messagesBetween") as MessageRow[]).reverse();
    },

    async memoryFacts(userId) {
      const res = await db.from("memory_facts").select("id, text").eq("user_id", userId).order("id");
      return must(res, "memoryFacts") as MemoryFact[];
    },
    async addMemoryFact(userId, text) {
      const res = await db.from("memory_facts").select("text").eq("user_id", userId);
      const rows = must(res, "addMemoryFact") as { text: string }[];
      const key = text.trim().toLowerCase();
      if (rows.some((r) => r.text.trim().toLowerCase() === key)) return "duplicate";
      if (rows.length >= 50) return "full";
      const { error } = await db.from("memory_facts").insert({ user_id: userId, text: text.trim() });
      // 23514: the memory_facts_cap trigger (a second request filled the 50th place first)
      if (error?.code === "23514") return "full";
      if (error) throw new Error(`addMemoryFact: ${error.message}`);
      return "added";
    },
    async deleteMemoryFact(userId, id) {
      const res = await db.from("memory_facts").delete().eq("id", id).eq("user_id", userId).select("id");
      return (must(res, "deleteMemoryFact") as { id: number }[]).length === 1;
    },
    async daySummaries(userId, sinceDay, limit) {
      const res = await db.from("day_summaries").select("id, day, text").eq("user_id", userId).gte("day", sinceDay)
        .order("day", { ascending: false }).limit(limit);
      return must(res, "daySummaries") as DaySummary[];
    },
    async hasDaySummary(userId, day) {
      const res = await db.from("day_summaries").select("id").eq("user_id", userId).eq("day", day).limit(1);
      return (must(res, "hasDaySummary") as { id: number }[]).length > 0;
    },
    async saveDaySummary(userId, day, text) {
      // on conflict (user_id, day) do nothing: a second tick in the same night does not overwrite
      const { error } = await db.from("day_summaries")
        .upsert({ user_id: userId, day, text }, { onConflict: "user_id,day", ignoreDuplicates: true });
      if (error) throw new Error(`saveDaySummary: ${error.message}`);
    },
    async deleteDaySummary(userId, id) {
      const res = await db.from("day_summaries").delete().eq("id", id).eq("user_id", userId).select("id");
      return (must(res, "deleteDaySummary") as { id: number }[]).length === 1;
    },
    async summaryCandidates(sinceIso) {
      const res = await db.from("profiles").select("id, timezone").eq("status", "active").gte("last_seen_at", sinceIso);
      return must(res, "summaryCandidates") as { id: string; timezone: string }[];
    },
    async announceRecipients() {
      const res = await db.from("profiles").select("id, telegram_id").eq("status", "active").eq("bot_blocked", false);
      return (must(res, "announceRecipients") as { id: string; telegram_id: number | string }[])
        .map((r) => ({ id: r.id, telegram_id: Number(r.telegram_id) }));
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

    async getNutrition(userId) {
      const res = await db.from("nutrition_profiles").select(NUTRITION_COLUMNS).eq("user_id", userId).maybeSingle();
      const row = must(res, "getNutrition") as NutritionRow | null;
      // numeric columns may arrive as strings
      return row && {
        ...row,
        weight_kg: row.weight_kg === null ? null : Number(row.weight_kg),
        goal_weight_kg: row.goal_weight_kg === null ? null : Number(row.goal_weight_kg),
      };
    },
    async saveNutrition(userId, row) {
      const { error } = await db.from("nutrition_profiles").upsert({ user_id: userId, ...row }, { onConflict: "user_id" });
      if (error) throw new Error(`saveNutrition: ${error.message}`);
    },
    async foodForDay(userId, day) {
      const res = await db.from("food_log").select(FOOD_COLUMNS).eq("user_id", userId).eq("day", day)
        .is("deleted_at", null).order("created_at").order("id");
      return (must(res, "foodForDay") as FoodRow[]).map((r) => ({ ...r, qty: r.qty === null ? null : Number(r.qty) }));
    },
    async addFood(rows: NewFood[]) {
      const res = await db.from("food_log").insert(rows).select(FOOD_COLUMNS);
      return must(res, "addFood") as FoodRow[];
    },
    async undoLastFood(userId, day) {
      const { data, error } = await db.from("food_log").select("id").eq("user_id", userId).eq("day", day)
        .is("deleted_at", null).order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1);
      if (error) throw new Error(`undoLastFood: ${error.message}`);
      const id = (data ?? [])[0]?.id as number | undefined;
      if (id === undefined) return null;
      // guarded by deleted_at is null: two undos at once remove two different entries, never one twice
      const res = await db.from("food_log").update({ deleted_at: new Date().toISOString() })
        .eq("id", id).is("deleted_at", null).select(FOOD_COLUMNS);
      return (must(res, "undoLastFood") as FoodRow[])[0] ?? null;
    },
    async deleteFood(userId, id) {
      const res = await db.from("food_log").update({ deleted_at: new Date().toISOString() })
        .eq("id", id).eq("user_id", userId).is("deleted_at", null).select("id");
      return (must(res, "deleteFood") as { id: number }[]).length === 1;
    },
    async saveWeight(userId, day, kg) {
      const { error } = await db.from("weight_log").upsert({ user_id: userId, day, kg }, { onConflict: "user_id,day" });
      if (error) throw new Error(`saveWeight: ${error.message}`);
    },
    async weightSince(userId, sinceDay) {
      const res = await db.from("weight_log").select("day, kg").eq("user_id", userId).gte("day", sinceDay).order("day");
      return (must(res, "weightSince") as WeightRow[]).map((w) => ({ day: w.day, kg: Number(w.kg) }));
    },
  };
}
