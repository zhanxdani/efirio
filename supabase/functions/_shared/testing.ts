// In-memory Store and AuthService for deno tests and SERVICES_MODE=mock runs. Mirrors the SQL semantics:
// redeem_invite, the compare-and-set on login_requests, the fixed-window rate limit.
import type { AuthService, Store } from "./store.ts";
import type { ScriptPatch } from "./content-store.ts";
import type {
  DigestCandidate,
  JobKind,
  JobRow,
  LocationRow,
  NewScript,
  NewTopic,
  ScriptRow,
  TopicRow,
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
  "claude-opus-5": { in: 5, out: 25, cache_read: 0.5, cache_write: 6.25, batch_factor: 0.5 },
  "claude-opus-4-8": { in: 5, out: 25, cache_read: 0.5, cache_write: 6.25, batch_factor: 0.5 },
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
  topics: (TopicRow & { user_id: string })[] = [];
  scripts: (ScriptRow & { user_id: string })[] = [];
  jobs: JobRow[] = [];
  locations: (LocationRow & { user_id: string })[] = [];
  photos = new Map<string, Uint8Array>();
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
      ig_username: null,
      timezone: "Asia/Bishkek",
      digest_time: "09:00:00",
      digest_sent_on: null,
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

  // --- content -------------------------------------------------------------------------------
  private cseq = 1000;
  private stamp() {
    return this.now().toISOString();
  }
  topicsForDay(userId: string, day: string) {
    return Promise.resolve(this.topics.filter((t) => t.user_id === userId && t.day === day)
      .sort((a, b) => a.color.localeCompare(b.color)).map(({ user_id: _u, ...t }) => t));
  }
  insertTopics(userId: string, rows: NewTopic[]) {
    const out = rows.map((r) => ({ ...r, id: ++this.cseq, created_at: this.stamp() }));
    this.topics.push(...out.map((t) => ({ ...t, user_id: userId })));
    return Promise.resolve(out);
  }
  listScripts(userId: string, opts: { day?: string; limit: number; includeArchived?: boolean }) {
    return Promise.resolve(this.scripts.filter((s) =>
      s.user_id === userId && (!opts.day || s.day === opts.day) && (opts.includeArchived || s.status !== "archived")
    ).sort((a, b) => b.id - a.id).slice(0, opts.limit).map(({ user_id: _u, ...s }) => structuredClone(s)));
  }
  getScript(userId: string, id: number) {
    const s = this.scripts.find((x) => x.user_id === userId && x.id === id);
    if (!s) return Promise.resolve(null);
    const { user_id: _u, ...row } = s;
    return Promise.resolve(structuredClone(row));
  }
  insertScript(userId: string, row: NewScript) {
    const s: ScriptRow & { user_id: string } = {
      ...structuredClone(row), id: ++this.cseq, user_id: userId, revision: 1, history: [], status: "ready",
      created_at: this.stamp(), updated_at: this.stamp(),
    };
    this.scripts.push(s);
    const { user_id: _u, ...out } = s;
    return Promise.resolve(structuredClone(out));
  }
  updateScript(userId: string, id: number, patch: ScriptPatch) {
    const s = this.scripts.find((x) => x.user_id === userId && x.id === id);
    if (!s) return Promise.resolve(null);
    Object.assign(s, structuredClone(patch), { updated_at: this.stamp() });
    const { user_id: _u, ...out } = s;
    return Promise.resolve(structuredClone(out));
  }
  createJob(userId: string, kind: JobKind, payload: Record<string, unknown>) {
    const j: JobRow = {
      id: ++this.cseq, user_id: userId, kind, payload: structuredClone(payload), state: "queued", result: null, error: null,
      created_at: this.stamp(), updated_at: this.stamp(),
    };
    this.jobs.push(j);
    return Promise.resolve(structuredClone(j));
  }
  getJob(id: number, userId?: string) {
    const j = this.jobs.find((x) => x.id === id && (!userId || x.user_id === userId));
    return Promise.resolve(j ? structuredClone(j) : null);
  }
  claimJob(id: number, staleBefore: string) {
    const j = this.jobs.find((x) => x.id === id);
    if (!j || !(j.state === "queued" || (j.state === "running" && j.updated_at < staleBefore))) return Promise.resolve(false);
    j.state = "running";
    j.updated_at = this.stamp();
    return Promise.resolve(true);
  }
  finishJob(id: number, state: "done" | "failed", result: Record<string, unknown> | null, error: string | null) {
    const j = this.jobs.find((x) => x.id === id);
    if (j) Object.assign(j, { state, result, error, updated_at: this.stamp() });
    return Promise.resolve();
  }
  countJobsSince(userId: string, sinceIso: string, kinds: JobKind[]) {
    return Promise.resolve(this.jobs.filter((j) => j.user_id === userId && j.created_at >= sinceIso && kinds.includes(j.kind)).length);
  }
  pendingJobs(userId: string) {
    return Promise.resolve(this.jobs.filter((j) => j.user_id === userId && (j.state === "queued" || j.state === "running")).map((j) => structuredClone(j)));
  }
  stuckJobs(queuedBefore: string, runningBefore: string, limit: number) {
    return Promise.resolve(this.jobs.filter((j) =>
      (j.state === "queued" && j.updated_at < queuedBefore) || (j.state === "running" && j.updated_at < runningBefore)
    ).slice(0, limit).map((j) => structuredClone(j)));
  }
  listLocations(userId: string) {
    return Promise.resolve(this.locations.filter((l) => l.user_id === userId).map(({ user_id: _u, ...l }) => ({ ...l })));
  }
  addLocation(userId: string, name: string, note: string | null) {
    if (this.locations.filter((l) => l.user_id === userId).length >= 10) {
      return Promise.reject(new Error("limit reached: locations allows at most 10 rows per user"));
    }
    const l = { id: ++this.cseq, user_id: userId, name, note, photo_path: null, created_at: this.stamp() };
    this.locations.push(l);
    const { user_id: _u, ...out } = l;
    return Promise.resolve(out);
  }
  setLocationPhoto(userId: string, id: number, path: string) {
    const l = this.locations.find((x) => x.user_id === userId && x.id === id);
    if (l) l.photo_path = path;
    return Promise.resolve();
  }
  putLocationPhoto(path: string, jpeg: Uint8Array) {
    this.photos.set(path, jpeg);
    return Promise.resolve();
  }
  signLocationPhotos(paths: string[]) {
    return Promise.resolve(Object.fromEntries(paths.filter((p) => this.photos.has(p)).map((p) => [p, `https://signed.test/${p}`])));
  }
  digestCandidates(): Promise<DigestCandidate[]> {
    return Promise.resolve(this.profiles.filter((p) => p.status === "active" && p.notifications && !p.bot_blocked).map((p) => ({
      id: p.id, telegram_id: p.telegram_id, timezone: p.timezone, digest_time: p.digest_time, digest_sent_on: p.digest_sent_on, niche: p.niche,
    })));
  }
  markDigestSent(userId: string, day: string) {
    const p = this.profiles.find((x) => x.id === userId);
    if (p) p.digest_sent_on = day;
    return Promise.resolve();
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
