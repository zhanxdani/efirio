// AuthService on Supabase Auth: the same flow as Fit-Fresh's auth-telegram (SPEC §9.2).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { anonClient } from "./db.ts";
import { derivePassword, emailFor } from "./auth.ts";
import { env } from "./env.ts";
import type { AuthService } from "./store.ts";
import type { Session } from "./types.ts";

export function supabaseAuth(admin: SupabaseClient): AuthService {
  async function password(telegramId: number) {
    return await derivePassword(env("AUTH_PASSWORD_PEPPER"), telegramId);
  }

  async function trySignIn(telegramId: number): Promise<Session | null> {
    const { data, error } = await anonClient().auth.signInWithPassword({
      email: emailFor(telegramId),
      password: await password(telegramId),
    });
    return error || !data.session
      ? null
      : { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
  }

  return {
    async ensureUser(telegramId) {
      const email = emailFor(telegramId);
      const pw = await password(telegramId);
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: pw,
        email_confirm: true,
        user_metadata: { telegram_id: telegramId },
      });
      if (!error && data.user) return data.user.id;
      // Already exists: find the profile (profiles.id = auth.users.id) and repair the password if the pepper changed.
      const { data: profile } = await admin.from("profiles").select("id").eq("telegram_id", telegramId).maybeSingle();
      if (!profile) throw new Error(`createUser failed: ${error?.message ?? "unknown"}`);
      return profile.id as string;
    },

    async signIn(telegramId) {
      const first = await trySignIn(telegramId);
      if (first) return first;
      // The user exists but the password does not match (the pepper was rotated): repair and retry.
      const { data: profile } = await admin.from("profiles").select("id").eq("telegram_id", telegramId).maybeSingle();
      if (!profile) throw new Error("no profile for this telegram_id");
      const { error } = await admin.auth.admin.updateUserById(profile.id as string, { password: await password(telegramId) });
      if (error) throw new Error(`updateUserById failed: ${error.message}`);
      const second = await trySignIn(telegramId);
      if (!second) throw new Error("signIn failed after password repair");
      return second;
    },
  };
}
