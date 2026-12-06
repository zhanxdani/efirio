// Live food by photo (pocket Efi §10): one JPEG of the plate to Haiku 5.5 through askImageJson (vision-live.ts),
// FOOD_PHOTO_SCHEMA, 10 s timeout. Costs money: only imported by the real functions, never by tests.
import { FOOD_PHOTO_PROMPT, FOOD_PHOTO_SCHEMA, FOOD_PHOTO_SYSTEM, FoodPhotoError, validateFoodGuess } from "./food-photo.ts";
import type { FoodPhotoChecker } from "./food-photo.ts";
import { askImageJson } from "./vision-live.ts";

export const FOOD_PHOTO_MAX_TOKENS = 600;
export const FOOD_PHOTO_TIMEOUT_MS = 10_000;

export function createLiveFoodPhoto(): FoodPhotoChecker {
  return {
    async guess(frame) {
      let r: Awaited<ReturnType<typeof askImageJson>>;
      try {
        r = await askImageJson({
          system: FOOD_PHOTO_SYSTEM, schema: FOOD_PHOTO_SCHEMA, frame, prompt: FOOD_PHOTO_PROMPT,
          maxTokens: FOOD_PHOTO_MAX_TOKENS, timeoutMs: FOOD_PHOTO_TIMEOUT_MS,
        });
      } catch (e) {
        throw new FoodPhotoError(e instanceof Error ? e.message : String(e));
      }
      return { value: validateFoodGuess(r.json), model: r.model, usage: r.usage };
    },
  };
}
