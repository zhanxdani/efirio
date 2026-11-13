import { adminClient } from "../_shared/db.ts";
import { env } from "../_shared/env.ts";
import { fail } from "../_shared/cors.ts";
import { supabaseStore } from "../_shared/store-supabase.ts";
import { handleAuthStart } from "./handler.ts";

Deno.serve(async (req) => {
  try {
    return await handleAuthStart(req, { store: supabaseStore(adminClient()), botUsername: env("BOT_USERNAME"), now: () => new Date() });
  } catch (e) {
    console.error("auth-start", e);
    return fail("server_error", "login request failed", 500);
  }
});
