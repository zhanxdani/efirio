// LLM interface (SPEC §7.1, §12.2) and the SERVICES_MODE=mock stand-in driven by a fixture script (SPEC §15).
import type { TokenUsage } from "./usage.ts";
import type { ToolDef } from "./tools.ts";

export type TextBlock = { type: "text"; text: string };
export type ToolUseBlock = { type: "tool_use"; id: string; name: string; input: unknown };
export type ToolResultBlock = { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };
/** The current camera frame (F-24): JPEG, base64. Only ever in the current turn, never in history. */
export type ImageBlock = { type: "image"; mediaType: "image/jpeg"; data: string };
export type AssistantBlock = TextBlock | ToolUseBlock;
export type UserBlock = TextBlock | ToolResultBlock | ImageBlock;

export type LlmMessage =
  | { role: "user"; content: string | UserBlock[] }
  | { role: "assistant"; content: AssistantBlock[] };

export interface LlmRequest {
  model: string;
  /** One block per element; `cache` marks the end of the stable, cacheable prefix. */
  system: { text: string; cache?: boolean }[];
  messages: LlmMessage[];
  tools: ToolDef[];
  maxTokens: number;
  signal?: AbortSignal;
}

export interface LlmResult {
  content: AssistantBlock[];
  stopReason: "end_turn" | "tool_use" | "max_tokens" | "refusal" | "other";
  usage: TokenUsage;
}

export interface LlmClient {
  /** Streams one model call; onText receives text deltas as they arrive. */
  stream(req: LlmRequest, onText: (delta: string) => void): Promise<LlmResult>;
}

export class LlmError extends Error {}

// ---------------------------------------------------------------------------------------------
// Mock: deterministic, no network, no cost.

export interface MockRule {
  match: RegExp;
  /** Tool the mock calls first, then it answers with `reply` once it sees the tool result. */
  tool?: { name: string; input: unknown };
  reply: string;
}

export const DEFAULT_MOCK_SCRIPT: MockRule[] = [
  { match: /в руках|что (это|у меня)/i, tool: { name: "tag_object", input: { label: "пачка чипсов" } }, reply: "Пачка чипсов." },
  { match: /посмотри на меня|видишь меня|камер/i, tool: { name: "show_scene", input: { scene: "camera" } }, reply: "Вижу тебя." },
  { match: /рацион|калори|что я ел/i, tool: { name: "show_scene", input: { scene: "ration" } }, reply: "Открыла рацион. Он пока пустой, заполни профиль." },
  { match: /сегодня|тем[ыа]/i, tool: { name: "show_scene", input: { scene: "today" } }, reply: "Открыла сцену на сегодня." },
  { match: /сценари/i, tool: { name: "show_scene", input: { scene: "scripts" } }, reply: "Открыла сценарии." },
  { match: /конкурент|разбор/i, tool: { name: "show_scene", input: { scene: "research" } }, reply: "Открыла разбор конкурентов." },
  { match: /настройк/i, tool: { name: "show_scene", input: { scene: "settings" } }, reply: "Открыла настройки." },
  { match: /сломай|plainfail/i, reply: "" },
];

const FALLBACK_REPLY = "Я на связи. Скажи, что показать: рацион, темы на сегодня или сценарии.";

function lastUserText(messages: LlmMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    const t = m.content.find((b): b is TextBlock => b.type === "text");
    if (t) return t.text;
  }
  return "";
}

function hasToolResultLast(messages: LlmMessage[]): boolean {
  const last = messages[messages.length - 1];
  return !!last && last.role === "user" && typeof last.content !== "string" && last.content.some((b) => b.type === "tool_result");
}

/** Text of the user turn that started this loop (before any tool results). */
function turnText(messages: LlmMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role !== "user") continue;
    if (typeof m.content === "string") return m.content;
    if (m.content.some((b) => b.type === "tool_result")) continue;
    const t = m.content.find((b): b is TextBlock => b.type === "text");
    if (t) return t.text;
  }
  return lastUserText(messages);
}

export function createMockLlm(script: MockRule[] = DEFAULT_MOCK_SCRIPT): LlmClient {
  let toolSeq = 0;
  return {
    stream(req, onText) {
      const text = turnText(req.messages);
      const rule = script.find((r) => r.match.test(text));
      const usage: TokenUsage = { input_tokens: 400, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

      if (rule && rule.reply === "" && !rule.tool) return Promise.reject(new LlmError("mock failure"));

      if (rule?.tool && !hasToolResultLast(req.messages)) {
        const block: ToolUseBlock = { type: "tool_use", id: `mock_tool_${++toolSeq}`, name: rule.tool.name, input: rule.tool.input };
        return Promise.resolve({ content: [block], stopReason: "tool_use", usage });
      }
      const reply = rule ? rule.reply : FALLBACK_REPLY;
      // Deliver in two chunks, like a stream.
      const mid = Math.max(1, Math.floor(reply.length / 2));
      onText(reply.slice(0, mid));
      onText(reply.slice(mid));
      return Promise.resolve({ content: [{ type: "text", text: reply }], stopReason: "end_turn", usage });
    },
  };
}
