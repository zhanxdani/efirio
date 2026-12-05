// Live place check (pocket Efi §9): one rear-camera JPEG to Haiku 5.5 through askImageJson (vision-live.ts),
// PLACE_CHECK_SCHEMA, 10 s timeout. Costs money: only imported by the real functions, never by tests.
import { PLACE_CHECK_SCHEMA, PLACE_CHECK_SYSTEM, PlaceCheckError, placeCheckPrompt, validatePlaceCheck } from "./place-check.ts";
import type { PlaceChecker } from "./place-check.ts";
import { askImageJson } from "./vision-live.ts";

export const PLACE_CHECK_MAX_TOKENS = 400;
export const PLACE_CHECK_TIMEOUT_MS = 10_000;

export function createLivePlaceChecker(): PlaceChecker {
  return {
    async check(frame, tone) {
      let r: Awaited<ReturnType<typeof askImageJson>>;
      try {
        r = await askImageJson({
          system: PLACE_CHECK_SYSTEM, schema: PLACE_CHECK_SCHEMA, frame, prompt: placeCheckPrompt(tone),
          maxTokens: PLACE_CHECK_MAX_TOKENS, timeoutMs: PLACE_CHECK_TIMEOUT_MS,
        });
      } catch (e) {
        throw new PlaceCheckError(e instanceof Error ? e.message : String(e));
      }
      return { value: validatePlaceCheck(r.json), model: r.model, usage: r.usage };
    },
  };
}
