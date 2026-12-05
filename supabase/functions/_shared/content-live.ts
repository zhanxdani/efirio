// Live script writer (SPEC §12.2): claude-opus-5-5, adaptive thinking, effort high, structured answer
// (output_config.format), server-side fallbacks (beta server-side-fallback-2026-07-01, fallbacks "default").
// Checked with the claude-api skill 17.11.2026. Costs money: only imported by the real functions, never by tests.
import Anthropic from "npm:@anthropic-ai/sdk@1";
import { env } from "./env.ts";
import {
  revisePrompt,
  SCRIPT_MODEL,
  SCRIPT_SCHEMA,
  scriptPrompt,
  TOPICS_SCHEMA,
  topicsPrompt,
  validateScript,
  validateTopics,
  WRITER_SYSTEM,
  WriterError,
} from "./content.ts";
import type { ScriptWriter, WriterResult } from "./content.ts";

const FALLBACK_BETA = "server-side-fallback-2026-07-01";
export const WRITER_MAX_TOKENS = 16000;

export function createLiveWriter(): ScriptWriter {
  let client: Anthropic | null = null;
  const api = () => (client ??= new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") }));

  async function ask<T>(prompt: string, schema: Record<string, unknown>, parse: (v: unknown) => T): Promise<WriterResult<T>> {
    let msg: Anthropic.Beta.BetaMessage;
    try {
      const params = {
        model: SCRIPT_MODEL,
        max_tokens: WRITER_MAX_TOKENS,
        betas: [FALLBACK_BETA],
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "high", format: { type: "json_schema", schema } },
        system: [{ type: "text", text: WRITER_SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: prompt }],
      };
      // fallbacks and the json_schema format are newer than some SDK typings: the cast keeps the documented shape.
      const stream = api().beta.messages.stream(params as unknown as Anthropic.Beta.MessageCreateParamsStreaming);
      msg = await stream.finalMessage();
    } catch (e) {
      throw new WriterError(e instanceof Error ? e.message : String(e));
    }
    // stop_reason first (§12.2): a refusal (after any fallback) or a cut answer is not a script.
    if (msg.stop_reason === "refusal") throw new WriterError("the model declined");
    if (msg.stop_reason === "max_tokens") throw new WriterError("the answer was cut at max_tokens");
    const text = msg.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("");
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new WriterError("the answer is not JSON");
    }
    return {
      value: parse(json),
      model: msg.model,
      usage: {
        input_tokens: msg.usage.input_tokens,
        output_tokens: msg.usage.output_tokens,
        cache_read_input_tokens: msg.usage.cache_read_input_tokens ?? 0,
        cache_creation_input_tokens: msg.usage.cache_creation_input_tokens ?? 0,
      },
    };
  }

  return {
    topics: (p, day, ideas) => ask(topicsPrompt(p, day, ideas), TOPICS_SCHEMA, validateTopics),
    script: (p, brief) => ask(scriptPrompt(p, brief), SCRIPT_SCHEMA, validateScript),
    revise: (p, current, instruction) => ask(revisePrompt(p, current, instruction), SCRIPT_SCHEMA, validateScript),
  };
}
