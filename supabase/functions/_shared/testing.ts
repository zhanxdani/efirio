// In-memory Store and AuthService for deno tests and SERVICES_MODE=mock runs. Mirrors the SQL semantics:
// redeem_invite, the compare-and-set on login_requests, the fixed-window rate limit.
import type { AuthService, Store } from "./store.ts";
import { ideaKey } from "./content-store.ts";
import type { ScriptPatch } from "./content-store.ts";
import type {
  CompetitorRow,
  CompetitorStatus,
  NewVideo,
  ResearchKind,
  ResearchRun,
  RunPatch,
  VideoRow,
  DigestCandidate,
  JobKind,
  JobRow,
  LocationRow,
  NewScript,
  NewStory,
  NewTopic,
  ScriptRow,
  StoryRow,
  TopicRow,
  AccessRequest,
  FoodRow,
  InviteResult,
  NewInvite,
  LoginRequest,
  LoginStatus,
  MemoryFact,
  MessageRow,
  DaySummary,
  IdeaRow,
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
  daily_shoot_seconds: 1200,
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
  note?: string | null;
  used_by?: string | null;
}

export class MemoryStore implements Store {
  profiles: Profile[] = [];
  invites: Invite[] = [];
  requests: (AccessRequest & { decided_by?: number })[] = [];
  logins: LoginRequest[] = [];
  usage: (UsageEvent & { created_at: string })[] = [];
  messages: (NewMessage & { id: number; created_at: string })[] = [];
  facts = new Map<string, MemoryFact[]>();
  summaries: (DaySummary & { user_id: string })[] = [];
  ideaRows: (IdeaRow & { user_id: string })[] = [];
  tts: TtsRow[] = [];
  nutrition = new Map<string, NutritionRow>();
  food: (FoodRow & { user_id: string; day: string; deleted_at: string | null })[] = [];
  weights: (WeightRow & { user_id: string })[] = [];
  topics: (TopicRow & { user_id: string })[] = [];
  stories: (StoryRow & { user_id: string })[] = [];
  scripts: (ScriptRow & { user_id: string })[] = [];
  jobs: JobRow[] = [];
  locations: (LocationRow & { user_id: string })[] = [];
  photos = new Map<string, Uint8Array>();
  competitors: (CompetitorRow & { user_id: string })[] = [];
  videos: VideoRow[] = [];
  runs: ResearchRun[] = [];
  settings: Settings = structuredClone(DEFAULT_SETTINGS);
  rate = new Map<string, number>();
  /** profiles.created_at and last_seen_at (not in Profile). */
  created = new Map<string, string>();
  lastSeen = new Map<string, string>();
  now = () => new Date();
  private seq = 0;
  /** memory_facts and day_summaries have their own identity columns. */
  private factSeq = 0;
  private summarySeq = 0;
  private ideaSeq = 0;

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
      accent: "fuchsia", // the DB default since 05.12.2026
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
    this.created.set(row.id, this.now().toISOString());
    return Promise.resolve(row);
  }
  patchProfile(id: string, patch: Parameters<Store["patchProfile"]>[1]) {
    const p = this.profiles.find((x) => x.id === id);
    const { last_seen_at, ...rest } = patch;
    if (p) Object.assign(p, rest);
    if (p && last_seen_at) this.lastSeen.set(id, last_seen_at);
    return Promise.resolve();
  }

  /** What the cascade from auth.users does in Postgres (§10.7): usage stays without the user, invites lose the link. */
  purgeUser(id: string) {
    this.profiles = this.profiles.filter((p) => p.id !== id);
    for (const u of this.usage) if (u.user_id === id) u.user_id = null;
    for (const i of this.invites) {
      if (i.created_by === id) i.created_by = null;
      if (i.used_by === id) i.used_by = null;
    }
    const self = this as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(self)) {
      if (k === "usage" || !Array.isArray(v)) continue;
      self[k] = v.filter((r: unknown) => !(r && typeof r === "object" && (r as { user_id?: unknown }).user_id === id));
    }
    for (const key of [...this.photos.keys()]) if (key.startsWith(`${id}/`)) this.photos.delete(key);
    this.facts.delete(id);
    this.nutrition.delete(id);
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
  createInvite(i: NewInvite) {
    if (this.invites.some((x) => x.code === i.code)) return Promise.reject(new Error("duplicate code"));
    this.invites.push({ ...i, used_count: 0, used_by: null });
    return Promise.resolve();
  }
  bindInvite(code: string, profileId: string) {
    const inv = this.invites.find((i) => i.code === code);
    if (inv && !inv.used_by) inv.used_by = profileId;
    return Promise.resolve();
  }

  openRequest(telegramId: number) {
    return Promise.resolve(this.requests.find((r) => r.telegram_id === telegramId && (r.status === "asked" || r.status === "pending")) ?? null);
  }
  getRequest(id: string) {
    return Promise.resolve(this.requests.find((r) => r.id === id) ?? null);
  }
  pendingRequests(limit: number) {
    return Promise.resolve(this.requests.filter((r) => r.status === "pending").slice(0, limit));
  }
  createRequest(r: { telegram_id: number; tg_username: string | null; first_name: string | null }) {
    if (this.requests.some((x) => x.telegram_id === r.telegram_id && (x.status === "asked" || x.status === "pending"))) {
      return Promise.reject(new Error("one open request per person"));
    }
    const row: AccessRequest = { id: `rq_${++this.seq}`, about: null, status: "asked", invite_code: null, created_at: this.now().toISOString(), ...r };
    this.requests.push(row);
    return Promise.resolve(row);
  }
  submitRequest(id: string, about: string) {
    const r = this.requests.find((x) => x.id === id && x.status === "asked");
    if (!r) return Promise.resolve(null);
    r.about = about;
    r.status = "pending";
    return Promise.resolve(r);
  }
  decideRequest(id: string, status: "approved" | "rejected", decidedBy: number, inviteCode: string | null) {
    const r = this.requests.find((x) => x.id === id && x.status === "pending");
    if (!r) return Promise.resolve(null);
    r.status = status;
    r.decided_by = decidedBy;
    r.invite_code = inviteCode;
    return Promise.resolve(r);
  }

  forgetTelegram(telegramId: number) {
    this.requests = this.requests.filter((r) => r.telegram_id !== telegramId);
    this.logins = this.logins.filter((l) => l.telegram_id !== telegramId);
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
  setSetting(key: OwnerSetting, value: number | boolean) {
    (this.settings as unknown as Record<string, unknown>)[key] = value;
    return Promise.resolve();
  }
  ownerUsers(): Promise<UserOverview[]> {
    const now = this.now();
    const week = now.getTime() - 7 * 86400_000;
    const month = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    return Promise.resolve(this.profiles.map((p) => {
      const mine = this.usage.filter((u) => u.user_id === p.id);
      const voice = mine.filter((u) => Date.parse(u.created_at) >= week && !("research" in u.units))
        .reduce((s, u) => s + (u.kind === "stt" ? u.units.seconds ?? 0 : u.kind === "tts" ? (u.units.chars ?? 0) / 15 : 0), 0);
      const spend = mine.filter((u) => Date.parse(u.created_at) >= month).reduce((s, u) => s + u.cost_usd, 0);
      return {
        id: p.id, telegram_id: p.telegram_id, tg_username: p.tg_username, first_name: p.first_name, display_name: p.display_name,
        status: p.status, is_owner: p.is_owner, last_seen_at: this.lastSeen.get(p.id) ?? null, created_at: this.created.get(p.id) ?? "",
        voice_seconds_7d: voice, spend_month_usd: spend,
      };
    }));
  }
  monthSpendByKind() {
    const d = this.now();
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const by = new Map<string, number>();
    for (const u of this.usage) if (Date.parse(u.created_at) >= start) by.set(u.kind, (by.get(u.kind) ?? 0) + u.cost_usd);
    return Promise.resolve([...by].map(([kind, usd]) => ({ kind, usd })).sort((a, b) => b.usd - a.usd));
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
      if (u.units.research) continue; // competitor transcripts are not the blogger's voice (migration 0011)
      if (u.units.shoot) continue; // reading in the studio has its own limit (migration 0018)
      if (u.kind === "stt") s += u.units.seconds ?? 0;
      if (u.kind === "tts") s += (u.units.chars ?? 0) / 15;
    }
    return Promise.resolve(s);
  }
  shootSecondsToday(userId: string) {
    const day = this.now().toISOString().slice(0, 10);
    let s = 0;
    for (const u of this.usage) {
      if (u.user_id === userId && u.created_at.startsWith(day) && u.kind === "stt" && u.units.shoot) s += u.units.seconds ?? 0;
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
    return Promise.resolve(rows.map((m) => ({ id: m.id, role: m.role, text: m.text, created_at: m.created_at })));
  }
  messagesBetween(userId: string, fromIso: string, toIso: string, limit: number): Promise<MessageRow[]> {
    const from = Date.parse(fromIso), to = Date.parse(toIso);
    const rows = this.messages.filter((m) => {
      const t = Date.parse(m.created_at);
      return m.user_id === userId && t >= from && t < to;
    }).slice(-limit);
    return Promise.resolve(rows.map((m) => ({ id: m.id, role: m.role, text: m.text, created_at: m.created_at })));
  }

  memoryFacts(userId: string): Promise<MemoryFact[]> {
    return Promise.resolve((this.facts.get(userId) ?? []).map((f) => ({ ...f })));
  }
  addMemoryFact(userId: string, text: string): Promise<"added" | "duplicate" | "full"> {
    const list = this.facts.get(userId) ?? [];
    const key = text.trim().toLowerCase();
    if (list.some((f) => f.text.trim().toLowerCase() === key)) return Promise.resolve("duplicate");
    if (list.length >= 50) return Promise.resolve("full"); // the memory_facts_cap trigger
    this.facts.set(userId, [...list, { id: ++this.factSeq, text: text.trim() }]);
    return Promise.resolve("added");
  }
  deleteMemoryFact(userId: string, id: number): Promise<boolean> {
    const list = this.facts.get(userId) ?? [];
    const rest = list.filter((f) => f.id !== id);
    this.facts.set(userId, rest);
    return Promise.resolve(rest.length < list.length);
  }
  daySummaries(userId: string, sinceDay: string, limit: number): Promise<DaySummary[]> {
    const rows = this.summaries.filter((d) => d.user_id === userId && d.day >= sinceDay)
      .sort((a, b) => b.day.localeCompare(a.day)).slice(0, limit);
    return Promise.resolve(rows.map(({ id, day, text }) => ({ id, day, text })));
  }
  hasDaySummary(userId: string, day: string): Promise<boolean> {
    return Promise.resolve(this.summaries.some((d) => d.user_id === userId && d.day === day));
  }
  saveDaySummary(userId: string, day: string, text: string): Promise<void> {
    // unique (user_id, day) ... on conflict do nothing
    if (!this.summaries.some((d) => d.user_id === userId && d.day === day)) {
      this.summaries.push({ id: ++this.summarySeq, user_id: userId, day, text });
    }
    return Promise.resolve();
  }
  deleteDaySummary(userId: string, id: number): Promise<boolean> {
    const before = this.summaries.length;
    this.summaries = this.summaries.filter((d) => !(d.id === id && d.user_id === userId));
    return Promise.resolve(this.summaries.length < before);
  }
  addIdea(userId: string, text: string): Promise<{ status: "added" | "duplicate" | "full"; idea: IdeaRow | null }> {
    const mine = this.ideaRows.filter((i) => i.user_id === userId);
    const same = mine.find((i) => ideaKey(i.text) === ideaKey(text)); // ideas_user_text_key
    if (same) return Promise.resolve({ status: "duplicate", idea: this.ideaOut(same) });
    const len = [...text].length;
    if (mine.length >= 100 || len < 3 || len > 300) return Promise.resolve({ status: "full", idea: null }); // ideas_cap, check
    const row = { id: ++this.ideaSeq, user_id: userId, text, used_topic_id: null, created_at: this.now().toISOString() };
    this.ideaRows.push(row);
    return Promise.resolve({ status: "added", idea: this.ideaOut(row) });
  }
  private ideaOut({ user_id: _u, ...i }: IdeaRow & { user_id: string }): IdeaRow {
    return { ...i };
  }
  private newestIdeas(userId: string): (IdeaRow & { user_id: string })[] {
    return this.ideaRows.filter((i) => i.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
  }
  ideas(userId: string, limit: number): Promise<IdeaRow[]> {
    return Promise.resolve(this.newestIdeas(userId).slice(0, limit).map((i) => this.ideaOut(i)));
  }
  unusedIdeas(userId: string, limit: number): Promise<IdeaRow[]> {
    return Promise.resolve(this.newestIdeas(userId).filter((i) => i.used_topic_id === null).slice(0, limit).map((i) => this.ideaOut(i)));
  }
  countIdeas(userId: string): Promise<number> {
    return Promise.resolve(this.ideaRows.filter((i) => i.user_id === userId).length);
  }
  deleteIdea(userId: string, id: number): Promise<boolean> {
    const before = this.ideaRows.length;
    this.ideaRows = this.ideaRows.filter((i) => !(i.id === id && i.user_id === userId));
    return Promise.resolve(this.ideaRows.length < before);
  }
  markIdeaUsed(userId: string, ideaId: number, topicId: number): Promise<void> {
    const i = this.ideaRows.find((x) => x.id === ideaId && x.user_id === userId);
    if (i) i.used_topic_id = topicId;
    return Promise.resolve();
  }
  summaryCandidates(sinceIso: string): Promise<{ id: string; timezone: string }[]> {
    const since = Date.parse(sinceIso);
    return Promise.resolve(
      this.profiles.filter((p) => {
        const seen = this.lastSeen.get(p.id);
        return p.status === "active" && seen !== undefined && Date.parse(seen) >= since;
      }).map((p) => ({ id: p.id, timezone: p.timezone })),
    );
  }
  announceRecipients(): Promise<{ id: string; telegram_id: number }[]> {
    return Promise.resolve(
      this.profiles.filter((p) => p.status === "active" && !p.bot_blocked).map((p) => ({ id: p.id, telegram_id: p.telegram_id })),
    );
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
    const out = rows.map((r) => ({ ...r, idea_id: r.idea_id ?? null, id: ++this.cseq, created_at: this.stamp() }));
    this.topics.push(...out.map((t) => ({ ...t, user_id: userId })));
    return Promise.resolve(out);
  }
  insertStories(userId: string, rows: NewStory[]): Promise<StoryRow[]> {
    const out: StoryRow[] = [];
    for (const r of rows) {
      if (this.stories.some((s) => s.user_id === userId && s.day === r.day && s.n === r.n)) continue;
      const row: StoryRow = { ...r, id: ++this.cseq, topic_id: null, status: "ready" };
      this.stories.push({ ...row, user_id: userId });
      out.push(row);
    }
    return Promise.resolve(out);
  }
  storiesForDay(userId: string, day: string): Promise<StoryRow[]> {
    return Promise.resolve(this.stories.filter((s) => s.user_id === userId && s.day === day)
      .sort((a, b) => a.n - b.n).map(({ user_id: _u, ...s }) => ({ ...s })));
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

  // --- research --------------------------------------------------------------------------------
  listCompetitors(userId: string) {
    return Promise.resolve(this.competitors.filter((c) => c.user_id === userId).map(({ user_id: _u, ...c }) => ({ ...c })));
  }
  addCompetitor(userId: string, username: string) {
    const own = this.competitors.filter((c) => c.user_id === userId);
    if (!/^[a-z0-9._]{1,30}$/.test(username)) return Promise.reject(new Error("check constraint: username"));
    if (own.length >= 10) return Promise.reject(new Error("limit reached: competitors allows at most 10 rows per user"));
    if (own.some((c) => c.username === username)) return Promise.reject(new Error("duplicate key value violates unique constraint"));
    const c = { id: ++this.cseq, user_id: userId, username, status: "active" as CompetitorStatus, last_collected_at: null };
    this.competitors.push(c);
    const { user_id: _u, ...out } = c;
    return Promise.resolve(out);
  }
  removeCompetitor(userId: string, username: string) {
    const i = this.competitors.findIndex((c) => c.user_id === userId && c.username === username);
    if (i >= 0) this.competitors.splice(i, 1);
    return Promise.resolve(i >= 0);
  }
  setCompetitorStatus(userId: string, username: string, status: CompetitorStatus, collectedAt?: string) {
    const c = this.competitors.find((x) => x.user_id === userId && x.username === username);
    if (c) Object.assign(c, { status }, collectedAt ? { last_collected_at: collectedAt } : {});
    return Promise.resolve();
  }
  upsertVideos(rows: NewVideo[]) {
    const out: VideoRow[] = [];
    const newIds: number[] = [];
    for (const r of rows) {
      const v = this.videos.find((x) => x.platform === r.platform && x.external_id === r.external_id);
      if (v) {
        Object.assign(v, { views: r.views, likes: r.likes, comments: r.comments, caption: r.caption });
        out.push({ ...v });
      } else {
        const nv: VideoRow = { ...r, id: ++this.cseq, transcript: null, transcribed_at: null };
        this.videos.push(nv);
        out.push({ ...nv });
        newIds.push(nv.id);
      }
    }
    return Promise.resolve({ rows: out, newIds });
  }
  videosOf(usernames: string[], sinceIso: string | null) {
    return Promise.resolve(this.videos.filter((v) => usernames.includes(v.username) && (!sinceIso || (v.posted_at ?? "") >= sinceIso))
      .sort((a, b) => (a.posted_at ?? "").localeCompare(b.posted_at ?? "")).map((v) => ({ ...v })));
  }
  getVideos(ids: number[]) {
    return Promise.resolve(this.videos.filter((v) => ids.includes(v.id)).map((v) => ({ ...v })));
  }
  setTranscript(videoId: number, text: string, _lang: string | null) {
    const v = this.videos.find((x) => x.id === videoId);
    if (v) Object.assign(v, { transcript: text, transcribed_at: this.stamp() });
    return Promise.resolve();
  }
  createRun(userId: string, kind: ResearchKind) {
    const r: ResearchRun = {
      id: ++this.cseq, user_id: userId, kind, state: "queued", apify_run_id: null, batch_id: null, video_ids: [], stats: null,
      error: null, started_at: this.stamp(), updated_at: this.stamp(), finished_at: null,
    };
    this.runs.push(r);
    return Promise.resolve(structuredClone(r));
  }
  getRun(id: number, userId?: string) {
    const r = this.runs.find((x) => x.id === id && (!userId || x.user_id === userId));
    return Promise.resolve(r ? structuredClone(r) : null);
  }
  latestRun(userId: string) {
    const r = this.runs.filter((x) => x.user_id === userId).sort((a, b) => b.id - a.id)[0];
    return Promise.resolve(r ? structuredClone(r) : null);
  }
  openRuns(limit: number, staleBefore: string) {
    return Promise.resolve(this.runs.filter((r) => !["done", "failed"].includes(r.state) && r.updated_at < staleBefore)
      .sort((a, b) => a.updated_at.localeCompare(b.updated_at)).slice(0, limit).map((r) => structuredClone(r)));
  }
  /** Each claim bumps updated_at by at least a millisecond, as the trigger's now() would between requests. */
  claimRun(id: number, state: ResearchRun["state"], updatedAt: string) {
    const r = this.runs.find((x) => x.id === id);
    if (!r || r.state !== state || r.updated_at !== updatedAt) return Promise.resolve(false);
    r.updated_at = new Date(Math.max(this.now().getTime(), Date.parse(updatedAt) + 1)).toISOString();
    return Promise.resolve(true);
  }
  advanceRun(id: number, from: ResearchRun["state"], patch: RunPatch) {
    const r = this.runs.find((x) => x.id === id);
    if (!r || r.state !== from) return Promise.resolve(false);
    Object.assign(r, structuredClone(patch), { updated_at: this.stamp() });
    return Promise.resolve(true);
  }
  runsSince(userId: string, sinceIso: string) {
    return Promise.resolve(this.runs.filter((r) => r.user_id === userId && r.started_at >= sinceIso).map((r) => structuredClone(r)));
  }
  researchCandidates() {
    const ids = new Set(this.competitors.filter((c) => c.status === "active").map((c) => c.user_id));
    return Promise.resolve(this.profiles.filter((p) => p.status === "active" && ids.has(p.id)).map((p) => ({ id: p.id, timezone: p.timezone })));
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
  /** Telegram ids whose sessions were revoked. */
  signedOut: number[] = [];
  signOutAll(telegramId: number) {
    this.signedOut.push(telegramId);
    return Promise.resolve();
  }
  deleted: string[] = [];
  deleteUser(userId: string) {
    this.deleted.push(userId);
    for (const [tg, id] of this.users) if (id === userId) this.users.delete(tg);
    this.store?.purgeUser(userId);
    return Promise.resolve();
  }
}

export interface SentMessage {
  chatId: number;
  text: string;
  keyboard?: { inline_keyboard: { text: string; url?: string; callback_data?: string; web_app?: { url: string } }[][] };
}

/** Records what the bot would send; `failWith` makes the next send throw (e.g. a 403 from Telegram). */
export class RecordingTg {
  sent: SentMessage[] = [];
  answered: { id: string; text?: string }[] = [];
  failWith: Error | null = null;
  /** Every message to these chats fails with the error (e.g. a 403 from someone who blocked the bot). */
  failFor = new Map<number, Error>();
  sendMessage(chatId: number, text: string, keyboard?: SentMessage["keyboard"]) {
    const always = this.failFor.get(chatId);
    if (always) return Promise.reject(always);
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
