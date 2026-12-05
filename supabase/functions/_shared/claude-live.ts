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
      content: m.content.map((b): Anthropic.ContentBlockParam => {
        if (b.type === "text") return { type: "text", text: b.text };
        if (b.type === "image") return { type: "image", source: { type: "base64", media_type: b.mediaType, data: b.data } };
        return { type: "tool_result", tool_use_id: b.tool_use_id, content: b.content, is_error: b.is_error ?? false };
      }),
    };
  });
}

function mapStop(r: string | null): LlmResult["stopReason"] {
  return r === "end_turn" || r === "tool_use" || r === "max_tokens" || r === "refusal" ? r : "other";
}

/** Thinking mode for the model comparison (SPEC §12.3). Conversation default: disabled (Haiku 5.5 accepts it at
 *  effort high or below). Sonnet 5.5 rejects "disabled": its thinking-off mode is "between_tools". */
export type ThinkingMode = "disabled" | "adaptive" | "between_tools";

export interface LiveLlmOptions {
  thinking?: ThinkingMode;
  effort?: "low" | "medium" | "high";
}

export function createLiveLlm(opts: LiveLlmOptions = {}): LlmClient {
  const client = new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") });
  const thinking = opts.thinking ?? "disabled";
  const effort = opts.effort ?? "low";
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
        // A call without tools (the night summary) sends none.
        ...(req.tools.length
          ? {
            tools: req.tools.map((t) => ({
              name: t.name,
              description: t.description,
              input_schema: t.input_schema,
              eager_input_streaming: true,
            })),
          }
          : {}),
        // between_tools is newer than some SDK typings: the cast keeps the request shape the API documents.
        thinking: { type: thinking } as Anthropic.ThinkingConfigParam,
        output_config: { effort },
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
