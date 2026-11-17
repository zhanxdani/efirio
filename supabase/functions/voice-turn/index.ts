// Deployed with verify_jwt = false: the JWT is verified inside (admin.auth.getUser), errors use our own shape.
import { createLiveLlm, LIVE_MODEL } from "../_shared/claude-live.ts";
import { createMockLlm } from "../_shared/claude.ts";
import { fail } from "../_shared/cors.ts";
import { adminClient, userIdFromRequest } from "../_shared/db.ts";
import { servicesMode } from "../_shared/env.ts";
import { createMockStt } from "../_shared/speech.ts";
import { lazyLiveStt } from "../_shared/speech-live.ts";
import { supabaseStore } from "../_shared/store-supabase.ts";
import { runInBackground, runtimeResearch, runtimeTg, runtimeWriter } from "../_shared/runtime.ts";
import { handleVoiceTurn } from "./handler.ts";

const mock = servicesMode() === "mock";
const llm = mock ? createMockLlm() : createLiveLlm();
const stt = mock ? createMockStt() : lazyLiveStt();
const writer = runtimeWriter();
const tg = runtimeTg();
const research = runtimeResearch();

Deno.serve(async (req) => {
  try {
    return await handleVoiceTurn(req, {
      store: supabaseStore(adminClient()),
      llm,
      stt,
      model: LIVE_MODEL,
      authenticate: userIdFromRequest,
      now: () => new Date(),
      writer,
      tg,
      background: runInBackground,
      research,
    });
  } catch (e) {
    console.error("voice-turn", e);
    return fail("server_error", "turn failed", 500);
  }
});
