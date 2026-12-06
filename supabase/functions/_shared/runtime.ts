// What the deployed functions share at runtime: background work after the response, the writer, Telegram.
import { createMockWriter } from "./content.ts";
import type { ScriptWriter } from "./content.ts";
import { createLiveWriter } from "./content-live.ts";
import { createMockFrameChecker } from "./frame-check.ts";
import type { FrameChecker } from "./frame-check.ts";
import { createLiveFrameChecker } from "./frame-check-live.ts";
import { createMockPlaceChecker } from "./place-check.ts";
import type { PlaceChecker } from "./place-check.ts";
import { createLivePlaceChecker } from "./place-check-live.ts";
import { createMockFoodPhoto } from "./food-photo.ts";
import type { FoodPhotoChecker } from "./food-photo.ts";
import { createLiveFoodPhoto } from "./food-photo-live.ts";
import { envOpt, servicesMode } from "./env.ts";
import { liveTg, mockTg } from "./telegram.ts";
import type { Tg } from "./telegram.ts";
import { parseOwnerIds } from "./auth.ts";
import { createMockAnalyzer, createMockCollector, createMockTranscriber } from "./research.ts";
import type { Analyzer, Collector, UrlTranscriber } from "./research.ts";
import { createLiveAnalyzer, createLiveCollector, createLiveTranscriber } from "./research-live.ts";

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

/** «Проверь кадр» in the studio: the fixed answer in mock mode, Haiku live. */
export function runtimeFrameChecker(): FrameChecker {
  return servicesMode() === "mock" ? createMockFrameChecker() : createLiveFrameChecker();
}

/** The place with the rear camera (pocket Efi §9): the fixed answer in mock mode, Haiku live. */
export function runtimePlaceChecker(): PlaceChecker {
  return servicesMode() === "mock" ? createMockPlaceChecker() : createLivePlaceChecker();
}

/** Food by photo (pocket Efi §10): two fixed dishes in mock mode, Haiku live. */
export function runtimeFoodPhoto(): FoodPhotoChecker {
  return servicesMode() === "mock" ? createMockFoodPhoto() : createLiveFoodPhoto();
}

/** The bot token is read lazily: a function without BOT_TOKEN still answers, sending fails with an error. */
export function runtimeTg(): Tg {
  if (servicesMode() === "mock") return mockTg(console.log);
  return liveTg(envOpt("BOT_TOKEN"));
}

/** Research services (stage 4): fixtures in mock mode, Apify + Scribe + Opus Batches live. */
export function runtimeResearch(): { collector: Collector; transcriber: UrlTranscriber; analyzer: Analyzer; ownerIds: number[] } {
  const ownerIds = [...parseOwnerIds(envOpt("OWNER_TELEGRAM_IDS"))];
  if (servicesMode() === "mock") {
    return { collector: createMockCollector(), transcriber: createMockTranscriber(), analyzer: createMockAnalyzer(), ownerIds };
  }
  return { collector: createLiveCollector(), transcriber: createLiveTranscriber(), analyzer: createLiveAnalyzer(), ownerIds };
}
