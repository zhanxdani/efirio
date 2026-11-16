// Row types the client reads (subset of supabase/migrations).
// TODO(spec): replace with `supabase gen types typescript --local` once a local Supabase stack exists.
export const ACCENTS = ["lime", "cobalt", "violet", "emerald", "fuchsia", "powder"] as const;
export type Accent = (typeof ACCENTS)[number];

export const SCENES = ["today", "camera", "ration", "research", "scripts", "script", "locations", "shoot", "settings"] as const;
export type Scene = (typeof SCENES)[number];

export function isAccent(v: unknown): v is Accent {
  return typeof v === "string" && (ACCENTS as readonly string[]).includes(v);
}

export function isScene(v: unknown): v is Scene {
  return typeof v === "string" && (SCENES as readonly string[]).includes(v);
}

export interface Profile {
  id: string;
  display_name: string | null;
  first_name: string | null;
  assistant_name: string;
  accent: Accent;
  tone: "strict" | "friendly" | "sarcastic";
  timezone: string;
  voice_key: string;
  walkie_mode: boolean;
}

export interface MessageRow {
  id: number;
  role: "user" | "assistant";
  text: string;
  created_at: string;
}
