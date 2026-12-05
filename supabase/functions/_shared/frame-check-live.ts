// Live «Проверь кадр» (laptop studio): one JPEG frame to Haiku 5.5 through askImageJson (vision-live.ts),
// FRAME_CHECK_SCHEMA, 10 s timeout. Costs money: only imported by the real functions, never by tests.
import { FRAME_CHECK_SCHEMA, FRAME_CHECK_SYSTEM, FrameCheckError, frameCheckPrompt, validateFrameCheck } from "./frame-check.ts";
import type { FrameChecker } from "./frame-check.ts";
import { askImageJson } from "./vision-live.ts";

export const FRAME_CHECK_MAX_TOKENS = 600;
export const FRAME_CHECK_TIMEOUT_MS = 10_000;

export function createLiveFrameChecker(): FrameChecker {
  return {
    async check(frame, tone) {
      let r: Awaited<ReturnType<typeof askImageJson>>;
      try {
        r = await askImageJson({
          system: FRAME_CHECK_SYSTEM, schema: FRAME_CHECK_SCHEMA, frame, prompt: frameCheckPrompt(tone),
          maxTokens: FRAME_CHECK_MAX_TOKENS, timeoutMs: FRAME_CHECK_TIMEOUT_MS,
        });
      } catch (e) {
        throw new FrameCheckError(e instanceof Error ? e.message : String(e));
      }
      return { value: validateFrameCheck(r.json), model: r.model, usage: r.usage };
    },
  };
}
