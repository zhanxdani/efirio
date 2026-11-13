export interface PublicEnv {
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  botUsername: string | null;
}

/** Only public values reach the client (VITE_*); secrets live on the server (SPEC §14). */
export function readEnv(raw: ImportMetaEnv = import.meta.env): PublicEnv {
  const clean = (v: string | undefined) => (v && v.trim() ? v.trim().replace(/\/$/, "") : null);
  return {
    supabaseUrl: clean(raw.VITE_SUPABASE_URL),
    supabaseAnonKey: clean(raw.VITE_SUPABASE_ANON_KEY),
    botUsername: clean(raw.VITE_BOT_USERNAME),
  };
}
