// One frame to claude-haiku-5-5 with a structured answer: the call shared by «Проверь кадр» (frame-check-live.ts),
// the place check (place-check-live.ts) and food by photo (food-photo-live.ts). Thinking off, effort low,
// output_config.format json_schema, the system text cached, one JPEG as a base64 image block, no retries.
// Checked with the claude-api skill 05.12.2026 (image block base64, json_schema on Haiku 5.5, stop_reason refusal /
// max_tokens first). Throws Error; the wrappers turn it into their own errors. Costs money: only imported by the real
// functions, never by tests.
import Anthropic from "npm:@anthropic-ai/sdk@1";
import { LIVE_MODEL } from "./claude-live.ts";
import { env } from "./env.ts";
import type { TokenUsage } from "./usage.ts";

let client: Anthropic | null = null;
const api = () => (client ??= new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") }));

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function askImageJson(o: {
  system: string;
  schema: object;
  frame: Uint8Array;
  prompt: string;
  maxTokens: number;
  timeoutMs: number;
}): Promise<{ json: unknown; usage: TokenUsage; model: string }> {
  const params = {
    model: LIVE_MODEL,
    max_tokens: o.maxTokens,
    thinking: { type: "disabled" },
    output_config: { effort: "low", format: { type: "json_schema", schema: o.schema } },
    system: [{ type: "text", text: o.system, cache_control: { type: "ephemeral" } }],
    messages: [{
      role: "user",
      content: [
        { type: "image", source: { type: "base64", media_type: "image/jpeg", data: toBase64(o.frame) } },
        { type: "text", text: o.prompt },
      ],
    }],
  };
  // The json_schema format is newer than some SDK typings: the cast keeps the documented shape.
  const msg = await api().messages.create(params as unknown as Anthropic.MessageCreateParamsNonStreaming, {
    signal: AbortSignal.timeout(o.timeoutMs),
    maxRetries: 0,
  });
  if (msg.stop_reason === "refusal") throw new Error("the model declined");
  if (msg.stop_reason === "max_tokens") throw new Error("the answer was cut at max_tokens");
  const text = msg.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join("");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("the answer is not JSON");
  }
  return {
    json,
    model: msg.model,
    usage: {
      input_tokens: msg.usage.input_tokens,
      output_tokens: msg.usage.output_tokens,
      cache_read_input_tokens: msg.usage.cache_read_input_tokens ?? 0,
      cache_creation_input_tokens: msg.usage.cache_creation_input_tokens ?? 0,
    },
  };
}
