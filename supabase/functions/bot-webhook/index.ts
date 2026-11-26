// Deployed with verify_jwt = false: the caller is Telegram, checked by X-Telegram-Bot-Api-Secret-Token.
import { supabaseAuth } from "../_shared/auth-live.ts";
import { parseOwnerIds } from "../_shared/auth.ts";
import { adminClient } from "../_shared/db.ts";
import { env, envOpt, servicesMode } from "../_shared/env.ts";
import { supabaseStore } from "../_shared/store-supabase.ts";
import { liveTg, mockTg } from "../_shared/telegram.ts";
import { handleWebhook } from "./handler.ts";

Deno.serve((req) => {
  const admin = adminClient();
  return handleWebhook(req, {
    store: supabaseStore(admin),
    auth: supabaseAuth(admin),
    tg: servicesMode() === "mock" ? mockTg(console.log) : liveTg(env("BOT_TOKEN")),
    ownerIds: parseOwnerIds(envOpt("OWNER_TELEGRAM_IDS")),
    appUrl: env("APP_URL"),
    botUsername: env("BOT_USERNAME"),
    webhookSecret: env("TELEGRAM_WEBHOOK_SECRET"),
    now: () => new Date(),
  });
});
