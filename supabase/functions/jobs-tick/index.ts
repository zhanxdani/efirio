// Called by pg_cron through jobs_tick_call() (migration 0010) with the x-cron-secret header; verify_jwt = false.
import { createLiveLlm, LIVE_MODEL } from "../_shared/claude-live.ts";
import { createMockLlm } from "../_shared/claude.ts";
import { fail } from "../_shared/cors.ts";
import { SUMMARY_KEEP_DAYS } from "../_shared/day-summary.ts";
import { adminClient } from "../_shared/db.ts";
import { parseOwnerIds } from "../_shared/auth.ts";
import { envOpt, servicesMode } from "../_shared/env.ts";
import { runInBackground, runtimeTg, runtimeWriter } from "../_shared/runtime.ts";
import { supabaseStore } from "../_shared/store-supabase.ts";
import { runtimeResearch } from "../_shared/runtime.ts";
import { handleTick } from "./handler.ts";

const writer = runtimeWriter();
const tg = runtimeTg();
// Night summaries (F-54a): the conversation model, one short call per blogger.
const llm = servicesMode() === "mock" ? createMockLlm([{ match: /./, reply: "Говорили о съёмке утренней сторис." }]) : createLiveLlm();

Deno.serve(async (req) => {
  try {
    const db = adminClient();
    return await handleTick(req, {
      store: supabaseStore(db),
      writer,
      tg,
      cronSecret: envOpt("CRON_SECRET") ?? "",
      appUrl: envOpt("APP_URL") ?? "",
      now: () => new Date(),
      background: runInBackground,
      research: runtimeResearch(),
      llm,
      model: LIVE_MODEL,
      ownerIds: [...parseOwnerIds(envOpt("OWNER_TELEGRAM_IDS"))],
      cleanup: async () => {
        const now = new Date().toISOString();
        await db.from("tts_queue").delete().lt("expires_at", now);
        await db.from("login_requests").delete().lt("expires_at", new Date(Date.now() - 24 * 3600_000).toISOString());
        // §10.7: competitors' reels are kept 90 days (numbers and captions only, no media).
        await db.from("videos").delete().lt("collected_at", new Date(Date.now() - 90 * 86_400_000).toISOString());
        // §10.7, N-8: messages (the transcripts of the conversation) 30 days, usage_events 13 months.
        await db.from("messages").delete().lt("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString());
        await db.from("usage_events").delete().lt("created_at", new Date(Date.now() - 396 * 86_400_000).toISOString());
        // pocket Efi §14, §10.7: the texts of the day's stories 30 days (ideas stay until the blogger deletes them).
        await db.from("stories").delete().lt("day", new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10));
        // F-54a: night summaries 7 days (the conversation reads the same 7).
        await db.from("day_summaries").delete().lt("day", new Date(Date.now() - SUMMARY_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10));
      },
    });
  } catch (e) {
    console.error("jobs-tick", e);
    return fail("server_error", "tick failed", 500);
  }
});
