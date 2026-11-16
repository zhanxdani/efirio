// In-memory Store and AuthService for deno tests and SERVICES_MODE=mock runs. Mirrors the SQL semantics:
// redeem_invite, the compare-and-set on login_requests, the fixed-window rate limit.
import type { AuthService, Store } from "./store.ts";
import type {
  FoodRow,
  InviteResult,
  LoginRequest,
  LoginStatus,
  MessageRow,
  NewLoginRequest,
  NewFood,
  NewMessage,
  NewProfile,
  NutritionRow,
  Profile,
  Session,
  Settings,
  TtsRow,
  UsageEvent,
  WeightRow,
} from "./types.ts";

export const DEFAULT_PRICES = {
  "claude-haiku-5-5": { in: 0.10, out: 0.50, cache_read: 0.01, cache_write: 0.125 },
  "claude-opus-5-5": { in: 4, out: 20, cache_read: 0.2, cache_write: 5, batch_factor: 0.5 },
  stt_per_min: 0.0034,
  tts_per_1k_chars: 0.04,
  apify_per_1k_results: 2.6,
};

export const DEFAULT_SETTINGS: Settings = {
  monthly_cap_usd: 30,
  daily_voice_seconds: 360,
  daily_text_messages: 100,
  daily_script_jobs: 10,
  paused: false,
  prices: DEFAULT_PRICES,
  voices: {
    v1: { label: "Голос 1", voice_id: "mock-voice-1" },
    v2: { label: "Голос 2", voice_id: "mock-voice-2" },
    v3: { label: "Голос 3", voice_id: null },
  },
};

interface Invite {
  code: string;
  created_by: string | null;
  max_uses: number;
  used_count: number;
  expires_at: string | null;
}

export class MemoryStore implements Store {
  profiles: Profile[] = [];
  invites: Invite[] = [];
  logins: LoginRequest[] = [];
  usage: (UsageEvent & { created_at: string })[] = [];
  messages: (NewMessage & { id: number; created_at: string })[] = [];
  facts = new Map<string, string[]>();
  tts: TtsRow[] = [];
  nutrition = new Map<string, NutritionRow>();
  food: (FoodRow & { user_id: string; day: string; deleted_at: string | null })[] = [];
  weights: (WeightRow & { user_id: string })[] = [];
  settings: Settings = structuredClone(DEFAULT_SETTINGS);
  rate = new Map<string, number>();
  now = () => new Date();
  private seq = 0;

  getProfileByTelegramId(telegramId: number) {
    return Promise.resolve(this.profiles.find((p) => p.telegram_id === telegramId) ?? null);
  }
  getProfileById(id: string) {
    return Promise.resolve(this.profiles.find((p) => p.id === id) ?? null);
  }
  createProfile(p: NewProfile): Promise<Profile> {
    const row: Profile = {
      id: p.id,
      telegram_id: p.telegram_id,
      tg_username: p.tg_username,
      first_name: p.first_name,
      display_name: p.display_name,
      assistant_name: "Эфи",
      voice_key: "v1",
      tone: "friendly",
      accent: "lime",
      niche: null,
      blog_tone: null,
      timezone: "Asia/Bishkek",
      notifications: true,
      is_owner: p.is_owner,
      status: "active",
      bot_blocked: false,
    };
    this.profiles.push(row);
    return Promise.resolve(row);
  }
  patchProfile(id: string, patch: Parameters<Store["patchProfile"]>[1]) {
    const p = this.profiles.find((x) => x.id === id);
    if (p) Object.assign(p, patch);
    return Promise.resolve();
  }

  addInvite(i: Partial<Invite> & { code: string }) {
    this.invites.push({ created_by: null, max_uses: 1, used_count: 0, expires_at: null, ...i });
  }
  redeemInvite(code: string): Promise<InviteResult> {
    const inv = this.invites.find((i) => i.code === code);
    if (!inv) return Promise.resolve({ result: "not_found" });
    if (inv.expires_at && new Date(inv.expires_at) <= this.now()) return Promise.resolve({ result: "expired" });
    if (inv.used_count >= inv.max_uses) return Promise.resolve({ result: "used_up" });
    inv.used_count++;
    return Promise.resolve({ result: "ok", created_by: inv.created_by });
  }
  refundInvite(code: string) {
    const inv = this.invites.find((i) => i.code === code);
    if (inv && inv.used_count > 0) inv.used_count--;
    return Promise.resolve();
  }

  createLoginRequest(r: NewLoginRequest): Promise<LoginRequest> {
    const row: LoginRequest = { id: `lr_${++this.seq}`, status: "pending", ...r };
    this.logins.push(row);
    return Promise.resolve(row);
  }
  findLoginByPublicId(publicId: string) {
    return Promise.resolve(this.logins.find((l) => l.public_id === publicId) ?? null);
  }
  findLoginBySecretHash(hash: string) {
    return Promise.resolve(this.logins.find((l) => l.secret_hash === hash) ?? null);
  }
  transitionLogin(id: string, from: LoginStatus, to: LoginStatus, patch?: { telegram_id?: number }) {
    const l = this.logins.find((x) => x.id === id);
    if (!l || l.status !== from) return Promise.resolve(false);
    l.status = to;
    if (patch?.telegram_id !== undefined) l.telegram_id = patch.telegram_id;
    return Promise.resolve(true);
  }
  bindLoginTelegram(id: string, telegramId: number) {
    const l = this.logins.find((x) => x.id === id);
    if (!l || l.telegram_id !== null) return Promise.resolve(false);
    l.telegram_id = telegramId;
    return Promise.resolve(true);
  }

  rateLimitHit(key: string, max: number, _windowSec: number) {
    const n = (this.rate.get(key) ?? 0) + 1;
    this.rate.set(key, n);
    return Promise.resolve(n <= max);
  }

  getSettings() {
    return Promise.resolve(this.settings);
  }
  monthSpendUsd() {
    const d = this.now();
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    return Promise.resolve(this.usage.filter((u) => Date.parse(u.created_at) >= start).reduce((s, u) => s + u.cost_usd, 0));
  }
  voiceSecondsToday(userId: string) {
    const day = this.now().toISOString().slice(0, 10);
    let s = 0;
    for (const u of this.usage) {
      if (u.user_id !== userId || !u.created_at.startsWith(day)) continue;
      if (u.kind === "stt") s += u.units.seconds ?? 0;
      if (u.kind === "tts") s += (u.units.chars ?? 0) / 15;
    }
    return Promise.resolve(s);
  }
  textMessagesToday(userId: string, _timezone: string) {
    const day = this.now().toISOString().slice(0, 10);
    return Promise.resolve(
      this.messages.filter((m) => m.user_id === userId && m.role === "user" && m.via === "text" && m.created_at.startsWith(day))
        .length,
    );
  }
  addUsage(e: UsageEvent) {
    this.usage.push({ ...e, created_at: this.now().toISOString() });
    return Promise.resolve();
  }

  recentMessages(userId: string, limit: number): Promise<MessageRow[]> {
    const rows = this.messages.filter((m) => m.user_id === userId).slice(-limit);
    return Promise.resolve(rows.map((m) => ({ id: m.id, role: m.role, text: m.text })));
  }
  memoryFacts(userId: string) {
    return Promise.resolve(this.facts.get(userId) ?? []);
  }
  insertMessage(m: NewMessage) {
    const id = ++this.seq;
    this.messages.push({ ...m, id, created_at: this.now().toISOString() });
    return Promise.resolve(id);
  }

  enqueueTts(row: { user_id: string; text: string; voice_key: string }) {
    const id = `00000000-0000-4000-8000-${String(++this.seq).padStart(12, "0")}`;
    this.tts.push({ id, ...row, expires_at: new Date(this.now().getTime() + 2 * 60_000).toISOString() });
    return Promise.resolve(id);
  }
  takeTts(id: string, userId: string) {
    const i = this.tts.findIndex((r) => r.id === id && r.user_id === userId);
    if (i < 0) return Promise.resolve(null);
    const [row] = this.tts.splice(i, 1);
    return Promise.resolve(row ?? null);
  }

  getNutrition(userId: string) {
    const r = this.nutrition.get(userId);
    return Promise.resolve(r ? { ...r } : null);
  }
  saveNutrition(userId: string, row: NutritionRow) {
    this.nutrition.set(userId, { ...row });
    return Promise.resolve();
  }
  foodForDay(userId: string, day: string): Promise<FoodRow[]> {
    return Promise.resolve(
      this.food.filter((f) => f.user_id === userId && f.day === day && !f.deleted_at)
        .map(({ id, name, qty, unit, kcal, source, created_at }) => ({ id, name, qty, unit, kcal, source, created_at })),
    );
  }
  addFood(rows: NewFood[]): Promise<FoodRow[]> {
    const out: FoodRow[] = [];
    for (const r of rows) {
      if (r.kcal < 0 || r.kcal > 5000) return Promise.reject(new Error("food_log_kcal_check"));
      const row = { ...r, id: ++this.seq, created_at: this.now().toISOString(), deleted_at: null };
      this.food.push(row);
      out.push({ id: row.id, name: r.name, qty: r.qty, unit: r.unit, kcal: r.kcal, source: r.source, created_at: row.created_at });
    }
    return Promise.resolve(out);
  }
  undoLastFood(userId: string, day: string): Promise<FoodRow | null> {
    const live = this.food.filter((f) => f.user_id === userId && f.day === day && !f.deleted_at);
    const last = live[live.length - 1];
    if (!last) return Promise.resolve(null);
    last.deleted_at = this.now().toISOString();
    const { id, name, qty, unit, kcal, source, created_at } = last;
    return Promise.resolve({ id, name, qty, unit, kcal, source, created_at });
  }
  deleteFood(userId: string, id: number) {
    const f = this.food.find((x) => x.id === id && x.user_id === userId && !x.deleted_at);
    if (f) f.deleted_at = this.now().toISOString();
    return Promise.resolve(!!f);
  }
  saveWeight(userId: string, day: string, kg: number) {
    const w = this.weights.find((x) => x.user_id === userId && x.day === day);
    if (w) w.kg = kg;
    else this.weights.push({ user_id: userId, day, kg });
    return Promise.resolve();
  }
  weightSince(userId: string, sinceDay: string): Promise<WeightRow[]> {
    return Promise.resolve(
      this.weights.filter((w) => w.user_id === userId && w.day >= sinceDay).sort((a, b) => a.day.localeCompare(b.day))
        .map(({ day, kg }) => ({ day, kg })),
    );
  }
}

export class FakeAuth implements AuthService {
  users = new Map<number, string>();
  constructor(private store?: MemoryStore) {}
  ensureUser(telegramId: number) {
    let id = this.users.get(telegramId);
    if (!id) {
      id = `user-${telegramId}`;
      this.users.set(telegramId, id);
    }
    return Promise.resolve(id);
  }
  signIn(telegramId: number): Promise<Session> {
    if (!this.users.has(telegramId)) return Promise.reject(new Error("no such user"));
    return Promise.resolve({ access_token: `at-${telegramId}`, refresh_token: `rt-${telegramId}` });
  }
}

export interface SentMessage {
  chatId: number;
  text: string;
  keyboard?: { inline_keyboard: { text: string; url?: string; callback_data?: string }[][] };
}

/** Records what the bot would send; `failWith` makes the next send throw (e.g. a 403 from Telegram). */
export class RecordingTg {
  sent: SentMessage[] = [];
  answered: { id: string; text?: string }[] = [];
  failWith: Error | null = null;
  sendMessage(chatId: number, text: string, keyboard?: SentMessage["keyboard"]) {
    if (this.failWith) {
      const e = this.failWith;
      this.failWith = null;
      return Promise.reject(e);
    }
    this.sent.push({ chatId, text, keyboard });
    return Promise.resolve();
  }
  answerCallback(id: string, text?: string) {
    this.answered.push({ id, text });
    return Promise.resolve();
  }
  last(): SentMessage {
    return this.sent[this.sent.length - 1]!;
  }
}

export interface SseEvent {
  type: string;
  data: Record<string, unknown>;
}

export function parseSse(body: string): SseEvent[] {
  return body.split("\n\n").filter((b) => b.trim()).map((block) => {
    const type = /^event: (.*)$/m.exec(block)?.[1] ?? "";
    const data = /^data: (.*)$/m.exec(block)?.[1] ?? "{}";
    return { type, data: JSON.parse(data) as Record<string, unknown> };
  });
}
