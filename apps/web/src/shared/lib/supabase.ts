import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readEnv } from "./env";

let client: SupabaseClient | null = null;

export function isConfigured(): boolean {
  const e = readEnv();
  return e.supabaseUrl !== null && e.supabaseAnonKey !== null;
}

export function supabase(): SupabaseClient {
  if (!client) {
    const e = readEnv();
    if (!e.supabaseUrl || !e.supabaseAnonKey) throw new Error("Supabase env is not set");
    // The session lives on the device until the user signs out (SPEC F-6).
    client = createClient(e.supabaseUrl, e.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
  }
  return client;
}

export function functionsUrl(name: string): string {
  const e = readEnv();
  if (!e.supabaseUrl) throw new Error("Supabase env is not set");
  return `${e.supabaseUrl}/functions/v1/${name}`;
}

/** Headers for calling our Edge Functions; `token` is the user's access token when there is one. */
export function functionHeaders(token?: string): Record<string, string> {
  const e = readEnv();
  const headers: Record<string, string> = { apikey: e.supabaseAnonKey ?? "" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}
