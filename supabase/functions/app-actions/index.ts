// Deployed with verify_jwt = false: the JWT is verified inside, errors use our own shape.
import { fail } from "../_shared/cors.ts";
import { adminClient, userIdFromRequest } from "../_shared/db.ts";
import { supabaseStore } from "../_shared/store-supabase.ts";
import { handleAppActions } from "./handler.ts";

Deno.serve(async (req) => {
  try {
    return await handleAppActions(req, {
      store: supabaseStore(adminClient()),
      authenticate: userIdFromRequest,
      now: () => new Date(),
    });
  } catch (e) {
    console.error("app-actions", e);
    return fail("server_error", "action failed", 500);
  }
});
