// Deployed with verify_jwt = false: the caller has no JWT yet, Telegram's signature on init_data is checked inside.
import { supabaseAuth } from "../_shared/auth-live.ts";
import { parseOwnerIds } from "../_shared/auth.ts";
import { fail } from "../_shared/cors.ts";
import { adminClient } from "../_shared/db.ts";
import { env, envOpt } from "../_shared/env.ts";
import { supabaseStore } from "../_shared/store-supabase.ts";
import { handleAuthTelegram } from "./handler.ts";

Deno.serve(async (req) => {
  try {
    const admin = adminClient();
    return await handleAuthTelegram(req, {
      store: supabaseStore(admin),
      auth: supabaseAuth(admin),
      ownerIds: parseOwnerIds(envOpt("OWNER_TELEGRAM_IDS")),
      botToken: env("BOT_TOKEN"),
      now: () => new Date(),
    });
  } catch (e) {
    console.error("auth-telegram", e);
    return fail("server_error", "login failed", 500);
  }
});
