// What the deployed functions share at runtime: background work after the response, the writer, Telegram.
import { createMockWriter } from "./content.ts";
import type { ScriptWriter } from "./content.ts";
import { createLiveWriter } from "./content-live.ts";
import { envOpt, servicesMode } from "./env.ts";
import { liveTg, mockTg } from "./telegram.ts";
import type { Tg } from "./telegram.ts";

interface EdgeRuntimeLike {
  waitUntil(p: Promise<unknown>): void;
}

/** Keeps the function alive until `p` settles (Supabase Edge Runtime), so a job finishes after the answer. */
export function runInBackground(p: Promise<unknown>): void {
  const rt = (globalThis as { EdgeRuntime?: EdgeRuntimeLike }).EdgeRuntime;
  const safe = p.catch((e) => console.error("background", e instanceof Error ? e.message : e));
  if (rt) rt.waitUntil(safe);
}

export function runtimeWriter(): ScriptWriter {
  return servicesMode() === "mock" ? createMockWriter() : createLiveWriter();
}

/** The bot token is read lazily: a function without BOT_TOKEN still answers, sending fails with an error. */
export function runtimeTg(): Tg {
  if (servicesMode() === "mock") return mockTg(console.log);
  return liveTg(envOpt("BOT_TOKEN"));
}
