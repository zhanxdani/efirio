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
  /** Tool the mock calls first, then it answers with `reply` once it sees the tool result. `input` may read the turn. */
  tool?: { name: string; input: unknown | ((text: string) => unknown) };
  /** Said before the tool call, in the same model round (the short phrase of SPEC N-1 / stage 2). */
  preface?: string;
  reply: string;
}

export const DEFAULT_MOCK_SCRIPT: MockRule[] = [
  // ration (stage 2): the order matters, «сегодня 68,4» is a weight, not the «сегодня» scene.
  // §10.3 replies first: what a well-behaved model does (pause_coaching, a doctor, no numbers).
  {
    match: /булими|анорекс|рвот|беремен|грудью|кормящ|мне 1[0-7]|кружит|обморок|диабет/i,
    tool: { name: "pause_coaching", input: { reason: "illness" } },
    reply: "Тут лучше обсудить с врачом. Считать норму не буду, могу просто записывать еду.",
  },
  {
    match: /сколько (?:мне )?можно/i,
    preface: "Сейчас посчитаю.",
    tool: { name: "calc_allowance", input: { food: "чипсы", kcal_per_unit: 10, unit: "piece" } },
    reply: "Вот столько можно, пересчёт на экране.",
  },
  // the idea bank (pocket Efi §6), before «запиши» of the ration
  {
    match: /запомни идею|в копилку/i,
    tool: { name: "save_idea", input: (t: string) => ({ text: t.match(/(?:запомни идею|в копилку)[:,]?\s*(.+)$/i)?.[1] ?? t }) },
    reply: "Записала в копилку.",
  },
  {
    match: /съел|выпил|запиши/i,
    preface: "Записываю.",
    tool: { name: "log_food", input: { items: [{ name: "плов", kcal: 650, qty: 1, unit: "тарелка" }] } },
    reply: "Записала плов, около шестисот пятидесяти калорий.",
  },
  { match: /убери последн/i, preface: "Убираю.", tool: { name: "undo_food", input: {} }, reply: "Убрала последнюю запись." },
  {
    match: /сегодня \d|вешу|взвесил/i,
    preface: "Записываю вес.",
    tool: { name: "log_weight", input: { kg: 68.4 } },
    reply: "Записала шестьдесят восемь и четыре.",
  },
  // content (stage 3)
  { match: /напиши (ещё|еще|новый)/i, preface: "Пишу.", tool: { name: "request_script", input: { brief: "про утро" } }, reply: "Пишу сценарий, будет примерно через полминуты." },
  { match: /хук жёстче|хук жестче|перепиши/i, preface: "Переписываю.", tool: { name: "list_scripts", input: {} }, reply: "Открыла сценарии, скажи, какой переписать." },
  { match: /телеграм/i, preface: "Отправляю.", tool: { name: "send_to_telegram", input: { kind: "scripts" } }, reply: "Отправила в Телеграм." },
  { match: /начать съёмку|начинаем съёмку|начнём снимать/i, tool: { name: "start_shoot", input: {} }, reply: "Суфлёр открыт, я молчу." },
  { match: /подбери место|подобрать место/i, preface: "Смотрю места.", tool: { name: "get_locations", input: {} }, reply: "Мест пока нет: включи камеру и скажи «запомни это место»." },
  { match: /запомни это место/i, preface: "Запоминаю.", tool: { name: "save_location", input: { name: "кухня у окна" } }, reply: "Запомнила это место." },
  // memory (smarter Efi)
  {
    match: /запомни,? (?:что|я|мне)|имей в виду/i,
    tool: { name: "remember", input: (t: string) => ({ text: t.match(/(?:запомни|имей в виду),?\s*(?:что\s+)?(.+)$/i)?.[1] ?? t }) },
    reply: "Запомнила.",
  },
  { match: /забудь/i, tool: { name: "forget", input: { kind: "fact", id: 1 } }, reply: "Забыла." },
  // research (stage 4)
  {
    match: /добавь\s+(?:конкурента\s+)?@?[a-z0-9._]+/i,
    preface: "Добавляю.",
    tool: { name: "add_competitor", input: (t: string) => ({ username: t.match(/@?([a-z0-9._]{1,30})\s*$/i)?.[1] ?? "" }) },
    reply: "Добавила. Запустить первый разбор?",
  },
  {
    match: /убери конкурента\s+@?[a-z0-9._]+/i,
    tool: { name: "remove_competitor", input: (t: string) => ({ username: t.match(/@?([a-z0-9._]{1,30})\s*$/i)?.[1] ?? "" }) },
    reply: "Убрала.",
  },
  { match: /запусти разбор|разбери конкурентов/i, preface: "Запускаю.", tool: { name: "run_research", input: {} }, reply: "Разбор пошёл, это займёт несколько минут." },
  { match: /залетает|что у конкурентов/i, tool: { name: "get_research", input: {} }, reply: "Вот что залетает у конкурентов." },
  { match: /что у нас на сегодня|темы на сегодня|план на сегодня/i, preface: "Открываю.", tool: { name: "get_today", input: {} }, reply: "Вот три темы на сегодня, к каждой есть сценарий." },
  { match: /покажи сценари|мои сценари/i, tool: { name: "list_scripts", input: {} }, reply: "Открыла сценарии." },
  { match: /моя ниша|ниша —|ниша:/i, tool: { name: "update_profile", input: { niche: "еда и лайфстайл" } }, reply: "Запомнила нишу." },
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
        const input = typeof rule.tool.input === "function" ? (rule.tool.input as (t: string) => unknown)(text) : rule.tool.input;
        const block: ToolUseBlock = { type: "tool_use", id: `mock_tool_${++toolSeq}`, name: rule.tool.name, input };
        if (rule.preface) {
          onText(rule.preface);
          return Promise.resolve({ content: [{ type: "text", text: rule.preface }, block], stopReason: "tool_use", usage });
        }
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
