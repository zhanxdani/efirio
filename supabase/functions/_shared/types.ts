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
  timezone: string;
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
