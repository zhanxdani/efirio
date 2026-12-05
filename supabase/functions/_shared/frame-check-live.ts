// Live «Проверь кадр» (laptop studio): claude-haiku-5-5, thinking off, effort low, structured answer
// (output_config.format with FRAME_CHECK_SCHEMA), one JPEG frame, 10 s timeout. Checked with the claude-api
// skill 05.12.2026 (image block base64, json_schema on Haiku 5.5, stop_reason refusal / max_tokens first).
// Costs money: only imported by the real functions, never by tests.
import Anthropic from "npm:@anthropic-ai/sdk@1";
import { LIVE_MODEL } from "./claude-live.ts";
import { env } from "./env.ts";
import { FRAME_CHECK_SCHEMA, FRAME_CHECK_SYSTEM, FrameCheckError, frameCheckPrompt, validateFrameCheck } from "./frame-check.ts";
import type { FrameChecker } from "./frame-check.ts";

export const FRAME_CHECK_MAX_TOKENS = 600;
export const FRAME_CHECK_TIMEOUT_MS = 10_000;

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function createLiveFrameChecker(): FrameChecker {
  let client: Anthropic | null = null;
  const api = () => (client ??= new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") }));

  return {
    async check(frame, tone) {
      let msg: Anthropic.Message;
      try {
        const params = {
          model: LIVE_MODEL,
          max_tokens: FRAME_CHECK_MAX_TOKENS,
          thinking: { type: "disabled" },
          output_config: { effort: "low", format: { type: "json_schema", schema: FRAME_CHECK_SCHEMA } },
          system: [{ type: "text", text: FRAME_CHECK_SYSTEM, cache_control: { type: "ephemeral" } }],
          messages: [{
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: "image/jpeg", data: toBase64(frame) } },
              { type: "text", text: frameCheckPrompt(tone) },
            ],
          }],
        };
        // The json_schema format is newer than some SDK typings: the cast keeps the documented shape.
        msg = await api().messages.create(params as unknown as Anthropic.MessageCreateParamsNonStreaming, {
          signal: AbortSignal.timeout(FRAME_CHECK_TIMEOUT_MS),
          maxRetries: 0,
        });
      } catch (e) {
        throw new FrameCheckError(e instanceof Error ? e.message : String(e));
      }
      if (msg.stop_reason === "refusal") throw new FrameCheckError("the model declined");
      if (msg.stop_reason === "max_tokens") throw new FrameCheckError("the answer was cut at max_tokens");
      const text = msg.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("");
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new FrameCheckError("the answer is not JSON");
      }
      return {
        value: validateFrameCheck(json),
        model: msg.model,
        usage: {
          input_tokens: msg.usage.input_tokens,
          output_tokens: msg.usage.output_tokens,
          cache_read_input_tokens: msg.usage.cache_read_input_tokens ?? 0,
          cache_creation_input_tokens: msg.usage.cache_creation_input_tokens ?? 0,
        },
      };
    },
  };
}
