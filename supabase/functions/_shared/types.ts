// Row shapes the functions work with (a subset of supabase/migrations, SPEC §8).

export type Tone = "strict" | "friendly" | "sarcastic";
export type Accent = "lime" | "cobalt" | "violet" | "emerald" | "fuchsia" | "powder";

export interface Profile {
  id: string;
  telegram_id: number;
  tg_username: string | null;
  first_name: string | null;
  display_name: string | null;
  assistant_name: string;
  voice_key: string;
  tone: Tone;
  accent: Accent;
  niche: string | null;
  blog_tone: string | null;
  ig_username: string | null;
  timezone: string;
  /** "HH:MM" or "HH:MM:SS", the blogger's local time of the morning digest (F-50). */
  digest_time: string;
  /** The local day the digest was last sent (server-only, migration 0010). */
  digest_sent_on: string | null;
  notifications: boolean;
  is_owner: boolean;
  status: "active" | "blocked";
  bot_blocked: boolean;
}

export interface NewProfile {
  id: string;
  telegram_id: number;
  tg_username: string | null;
  first_name: string | null;
  display_name: string | null;
  is_owner: boolean;
  invited_by: string | null;
  invite_code: string | null;
  locale: string;
}

export type LoginKind = "device" | "link";
export type LoginStatus = "pending" | "approved" | "denied" | "used" | "expired";

export interface LoginRequest {
  id: string;
  kind: LoginKind;
  public_id: string | null;
  secret_hash: string;
  match_code: string | null;
  user_agent: string | null;
  telegram_id: number | null;
  status: LoginStatus;
  expires_at: string;
}

export interface NewLoginRequest {
  kind: LoginKind;
  public_id: string | null;
  secret_hash: string;
  match_code: string | null;
  user_agent: string | null;
  telegram_id: number | null;
  expires_at: string;
}

export interface NewInvite {
  code: string;
  created_by: string | null;
  max_uses: number;
  expires_at: string | null;
  note: string | null;
}

export type RequestStatus = "asked" | "pending" | "approved" | "rejected";

/** Заявка в демо (SPEC F-7b). */
export interface AccessRequest {
  id: string;
  telegram_id: number;
  tg_username: string | null;
  first_name: string | null;
  about: string | null;
  status: RequestStatus;
  invite_code: string | null;
  created_at: string;
}

export type InviteResult =
  | { result: "ok"; created_by: string | null }
  | { result: "not_found" | "expired" | "used_up" };

export interface ModelPrice {
  in: number;
  out: number;
  cache_read: number;
  cache_write: number;
  batch_factor?: number;
}

export interface Prices {
  [model: string]: ModelPrice | number;
}

export interface Voice {
  label: string;
  /** ElevenLabs voice id; null until the owner picks the voice by ear (SPEC §17.2). */
  voice_id: string | null;
}

export interface Settings {
  monthly_cap_usd: number;
  daily_voice_seconds: number;
  /** Reading aloud in the laptop studio, its own daily limit (migration 0018). */
  daily_shoot_seconds: number;
  daily_text_messages: number;
  daily_script_jobs: number;
  paused: boolean;
  prices: Prices;
  /** app_settings.voices: v1, v2, v3 (SPEC §8). */
  voices: Record<string, Voice>;
}

export interface TtsRow {
  id: string;
  user_id: string;
  text: string;
  voice_key: string;
  expires_at: string;
}

export type UsageKind = "stt" | "llm_live" | "llm_scripts" | "llm_research" | "tts" | "apify";

/** A row of /users: owner_users() (SPEC F-60, migration 0013). */
export interface UserOverview {
  id: string;
  telegram_id: number;
  tg_username: string | null;
  first_name: string | null;
  display_name: string | null;
  status: "active" | "blocked";
  is_owner: boolean;
  last_seen_at: string | null;
  created_at: string;
  /** The blogger's own voice and the assistant's speech, seconds; research transcripts are left out. */
  voice_seconds_7d: number;
  spend_month_usd: number;
}

/** app_settings keys the owner changes from the bot (F-58, F-59, F-60). */
export type OwnerSetting = "monthly_cap_usd" | "daily_voice_seconds" | "paused";

export interface UsageEvent {
  user_id: string | null;
  kind: UsageKind;
  units: Record<string, number>;
  cost_usd: number;
}

export interface MessageRow {
  id: number;
  role: "user" | "assistant";
  text: string;
  created_at: string;
}

/** A fact the blogger asked to remember (memory_facts, F-54). */
export interface MemoryFact {
  id: number;
  text: string;
}

/** A night summary of one day of talk (day_summaries, F-54a); `day` is the blogger's local date. */
export interface DaySummary {
  id: number;
  day: string;
  text: string;
}

/** An idea in the bank (pocket Efi §6, migration 0019): as said, 3–300 characters; used_topic_id once it became a topic. */
export interface IdeaRow {
  id: number;
  text: string;
  used_topic_id: number | null;
  created_at: string;
}

export interface NewMessage {
  user_id: string;
  role: "user" | "assistant";
  text: string;
  via: "voice" | "text" | "event";
  scene?: string | null;
  tools?: { name: string; ok: boolean }[] | null;
  timings?: Record<string, number> | null;
}

export interface Session {
  access_token: string;
  refresh_token: string;
}

// --- ration (SPEC §8 nutrition_profiles, food_log, weight_log) -----------------------------------

export interface NutritionRow {
  sex: "female" | "male" | null;
  birth_year: number | null;
  height_cm: number | null;
  weight_kg: number | null;
  activity: "low" | "light" | "medium" | "high" | null;
  goal_weight_kg: number | null;
  goal_date: string | null;
  /** Computed by the server (§10.1); null while the profile is incomplete. */
  daily_kcal: number | null;
  /** false = neutral logging only (§10.3). */
  coaching: boolean;
}

export type FoodSource = "voice" | "camera" | "manual";

export interface FoodRow {
  id: number;
  name: string;
  qty: number | null;
  unit: string | null;
  kcal: number;
  source: FoodSource;
  created_at: string;
}

export interface NewFood {
  user_id: string;
  day: string;
  name: string;
  qty: number | null;
  unit: string | null;
  kcal: number;
  source: FoodSource;
}

export interface WeightRow {
  day: string;
  kg: number;
}

// --- content (SPEC §8 topics, scripts, locations, jobs) --------------------------------------------

export type TopicColor = "a" | "b" | "c";

export interface TopicRow {
  id: number;
  day: string;
  title: string;
  why: string;
  color: TopicColor;
  source: "research" | "niche";
  evidence_video_ids?: number[];
  /** The idea from the bank this topic took (pocket Efi §6). */
  idea_id?: number | null;
  created_at: string;
}

export interface NewTopic {
  day: string;
  title: string;
  why: string;
  color: TopicColor;
  source: "research" | "niche";
  /** The reels that show the pattern (F-48), research topics only. */
  evidence_video_ids?: number[];
  idea_id?: number | null;
}

/** A story of the day (pocket Efi §7, migration 0019): what to show and the exact words, 10–15 seconds. */
export interface StoryRow {
  id: number;
  day: string;
  n: number;
  topic_id: number | null;
  show: string;
  text: string;
  status: "ready" | "shot";
}

export interface NewStory {
  day: string;
  n: number;
  show: string;
  text: string;
}

export interface Beat {
  label: string;
  /** The exact words said aloud in this step; empty when the step is only an action. */
  text: string;
  /** What to do or show in the frame (laptop studio). Older scripts have no `show`: see splitBeat. */
  show?: string;
}

/** What a writer produces (F-35): title, hook, 3–6 beats, call to action, duration. */
export interface ScriptBody {
  title: string;
  hook: string;
  beats: Beat[];
  cta: string;
  duration_sec: number;
}

export type ScriptStatus = "writing" | "ready" | "sent" | "shot" | "archived" | "failed";

export interface ScriptRow extends ScriptBody {
  id: number;
  topic_id: number | null;
  day: string | null;
  revision: number;
  /** Up to 5 earlier versions (F-37), newest first. */
  history: ScriptBody[];
  status: ScriptStatus;
  created_at: string;
  updated_at: string;
}

export interface NewScript extends ScriptBody {
  topic_id: number | null;
  day: string | null;
}

export type JobKind = "script" | "revise" | "topics";
export type JobState = "queued" | "running" | "done" | "failed";

export interface JobRow {
  id: number;
  user_id: string;
  kind: JobKind;
  payload: Record<string, unknown>;
  state: JobState;
  result: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export interface LocationRow {
  id: number;
  name: string;
  note: string | null;
  photo_path: string | null;
  created_at: string;
}

/** A blogger the morning digest may go to (F-50). */
export interface DigestCandidate {
  id: string;
  telegram_id: number;
  timezone: string;
  digest_time: string;
  digest_sent_on: string | null;
  niche: string | null;
}

// --- research (SPEC §8 competitors, videos, research_runs) -----------------------------------------

export type CompetitorStatus = "active" | "not_found" | "private" | "paused";

export interface CompetitorRow {
  id: number;
  username: string;
  status: CompetitorStatus;
  last_collected_at: string | null;
}

/** Public metadata of a competitor's reel (shared by everyone, §8 videos). No preview is ever stored (F-49). */
export interface NewVideo {
  platform: "instagram";
  external_id: string;
  username: string;
  url: string;
  caption: string | null;
  posted_at: string | null;
  duration_sec: number | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
}

export interface VideoRow extends NewVideo {
  id: number;
  transcript: string | null;
  transcribed_at: string | null;
}

export type ResearchKind = "first" | "nightly" | "manual";
export type ResearchState = "queued" | "collecting" | "transcribing" | "analyzing" | "done" | "failed";

export interface ResearchStats {
  usernames?: string[];
  collected?: number;
  new?: number;
  strong?: number;
  transcribed?: number;
  /** Strong reels still to transcribe this run: id and the media URL from the collector (short-lived). */
  pending?: { video_id: number; url: string }[];
  /** Strong reels that go to the analysis. */
  analysis_ids?: number[];
  /** Ideas from the bank sent with the analysis, in the prompt's order (idea N is idea_ids[N-1]). */
  idea_ids?: number[];
  missing?: string[];
  private?: string[];
  fallback?: boolean;
}

export interface ResearchRun {
  id: number;
  user_id: string;
  kind: ResearchKind;
  state: ResearchState;
  apify_run_id: string | null;
  batch_id: string | null;
  video_ids: number[];
  stats: ResearchStats | null;
  error: string | null;
  started_at: string;
  updated_at: string;
  finished_at: string | null;
}

export type RunPatch = Partial<Pick<ResearchRun, "state" | "apify_run_id" | "batch_id" | "video_ids" | "stats" | "error" | "finished_at">>;
