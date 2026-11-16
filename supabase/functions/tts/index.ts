// Deployed with verify_jwt = false: the JWT is verified inside (admin.auth.getUser), errors use our own shape.
import { fail } from "../_shared/cors.ts";
import { adminClient, userIdFromRequest } from "../_shared/db.ts";
import { servicesMode } from "../_shared/env.ts";
import { createMockTts } from "../_shared/speech.ts";
import { lazyLiveTts } from "../_shared/speech-live.ts";
import { supabaseStore } from "../_shared/store-supabase.ts";
import { handleTts } from "./handler.ts";

const tts = servicesMode() === "mock" ? createMockTts() : lazyLiveTts();

Deno.serve(async (req) => {
  try {
    return await handleTts(req, {
      store: supabaseStore(adminClient()),
      tts,
      authenticate: userIdFromRequest,
      now: () => new Date(),
    });
  } catch (e) {
    console.error("tts", e);
    return fail("server_error", "tts failed", 500);
  }
});
