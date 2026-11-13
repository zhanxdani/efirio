// Live Claude client (SPEC §12.2): claude-haiku-5-5, streaming, eager tool-input streaming, effort low,
// thinking disabled, no temperature. Costs money: only imported by the real functions, never by tests.
import Anthropic from "npm:@anthropic-ai/sdk@1";
import { env } from "./env.ts";
import type { AssistantBlock, LlmClient, LlmMessage, LlmRequest, LlmResult } from "./claude.ts";
import { LlmError } from "./claude.ts";

export const LIVE_MODEL = "claude-haiku-5-5";

function toApiMessages(messages: LlmMessage[]): Anthropic.MessageParam[] {
  return messages.map((m) => {
    if (m.role === "assistant") {
      return {
        role: "assistant",
        content: m.content.map((b) =>
          b.type === "text"
            ? { type: "text" as const, text: b.text }
            : { type: "tool_use" as const, id: b.id, name: b.name, input: b.input }
        ),
      };
    }
    if (typeof m.content === "string") return { role: "user", content: m.content };
    return {
      role: "user",
      content: m.content.map((b) =>
        b.type === "text"
          ? { type: "text" as const, text: b.text }
          : { type: "tool_result" as const, tool_use_id: b.tool_use_id, content: b.content, is_error: b.is_error ?? false }
      ),
    };
  });
}

function mapStop(r: string | null): LlmResult["stopReason"] {
  return r === "end_turn" || r === "tool_use" || r === "max_tokens" || r === "refusal" ? r : "other";
}

export function createLiveLlm(): LlmClient {
  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
  return {
    async stream(req: LlmRequest, onText: (delta: string) => void): Promise<LlmResult> {
      const params: Anthropic.MessageCreateParamsStreaming = {
        model: req.model,
        max_tokens: req.maxTokens,
        stream: true,
        system: req.system.map((s) => ({
          type: "text" as const,
          text: s.text,
          ...(s.cache ? { cache_control: { type: "ephemeral" as const } } : {}),
        })),
        messages: toApiMessages(req.messages),
        tools: req.tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.input_schema,
          eager_input_streaming: true,
        })),
        thinking: { type: "disabled" },
        output_config: { effort: "low" },
      };
      try {
        const stream = client.messages.stream(params, { signal: req.signal });
        stream.on("text", (delta: string) => onText(delta));
        const msg = await stream.finalMessage();
        const content: AssistantBlock[] = [];
        for (const b of msg.content) {
          if (b.type === "text") content.push({ type: "text", text: b.text });
          else if (b.type === "tool_use") content.push({ type: "tool_use", id: b.id, name: b.name, input: b.input });
        }
        return {
          content,
          stopReason: mapStop(msg.stop_reason),
          usage: {
            input_tokens: msg.usage.input_tokens,
            output_tokens: msg.usage.output_tokens,
            cache_read_input_tokens: msg.usage.cache_read_input_tokens ?? 0,
            cache_creation_input_tokens: msg.usage.cache_creation_input_tokens ?? 0,
          },
        };
      } catch (e) {
        if (e instanceof Anthropic.APIError || e instanceof Error) throw new LlmError(e.message);
        throw e;
      }
    },
  };
}
