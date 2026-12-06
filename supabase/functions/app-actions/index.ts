// Deployed with verify_jwt = false: the JWT is verified inside, errors use our own shape.
import { fail } from "../_shared/cors.ts";
import { supabaseAuth } from "../_shared/auth-live.ts";
import { adminClient, userIdFromRequest } from "../_shared/db.ts";
import { supabaseStore } from "../_shared/store-supabase.ts";
import {
  runInBackground,
  runtimeFoodPhoto,
  runtimeFrameChecker,
  runtimePlaceChecker,
  runtimeResearch,
  runtimeTg,
  runtimeWriter,
} from "../_shared/runtime.ts";
import { handleAppActions } from "./handler.ts";

const writer = runtimeWriter();
const tg = runtimeTg();
const research = runtimeResearch();
const frameChecker = runtimeFrameChecker();
const placeChecker = runtimePlaceChecker();
const foodPhoto = runtimeFoodPhoto();

Deno.serve(async (req) => {
  try {
    return await handleAppActions(req, {
      store: supabaseStore(adminClient()),
      authenticate: userIdFromRequest,
      now: () => new Date(),
      writer,
      tg,
      background: runInBackground,
      research,
      auth: supabaseAuth(adminClient()),
      frameChecker,
      placeChecker,
      foodPhoto,
    });
  } catch (e) {
    console.error("app-actions", e);
    return fail("server_error", "action failed", 500);
  }
});
