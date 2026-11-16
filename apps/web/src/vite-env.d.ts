/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_BOT_USERNAME?: string;
  /** Optional override of the MediaPipe hand model URL (self-hosting). */
  readonly VITE_HAND_MODEL_URL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
