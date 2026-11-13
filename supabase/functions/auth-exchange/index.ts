import { supabaseAuth } from "../_shared/auth-live.ts";
import { parseOwnerIds } from "../_shared/auth.ts";
import { fail } from "../_shared/cors.ts";
import { adminClient } from "../_shared/db.ts";
import { envOpt } from "../_shared/env.ts";
import { supabaseStore } from "../_shared/store-supabase.ts";
import { handleAuthExchange } from "./handler.ts";

Deno.serve(async (req) => {
  try {
    const admin = adminClient();
    return await handleAuthExchange(req, {
      store: supabaseStore(admin),
      auth: supabaseAuth(admin),
      ownerIds: parseOwnerIds(envOpt("OWNER_TELEGRAM_IDS")),
      now: () => new Date(),
    });
  } catch (e) {
    console.error("auth-exchange", e);
    return fail("server_error", "token exchange failed", 500);
  }
});
