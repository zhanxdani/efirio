// Memory tools of the conversation model (smarter Efi, 05.12.2026; F-54, F-54a). The server executes them; the
// input is validated first (eager input streaming may deliver truncated JSON). Facts are stored only when the
// blogger asks (owner's decision); forget removes a fact, a night summary or an idea of this blogger only; save_idea puts an
// idea in the bank (pocket Efi §6). No client events:
// the settings read the facts under RLS.
import type { Store } from "./store.ts";
import { IDEA_MAX, IDEA_MIN, IDEAS_MAX, saveIdea } from "./ideas.ts";
import { tidyPhrase } from "./tidy.ts";
import type { ToolDef, ToolOutcome, ToolState } from "./tools.ts";

export const FACT_MIN = 3;
export const FACT_MAX = 200; // memory_facts.text check
export const FACTS_MAX = 50; // the memory_facts_cap trigger

export const MEMORY_TOOL_DEFS: ToolDef[] = [
  {
    name: "remember",
    description:
      "Запомнить факт о блогере надолго. Вызывай только когда блогер сам просит запомнить («запомни, что…», «имей в виду…»). " +
      "Текст — одной короткой фразой, как сказал блогер: «сына зовут Алихан, ему 8 месяцев». Не запоминай вес, диагнозы и чужие тайны.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: { text: { type: "string", description: `Факт, ${FACT_MIN}–${FACT_MAX} символов` } },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: "forget",
    description:
      "Забыть, когда блогер просит («забудь, что…», «забудь, о чём мы вчера говорили», «удали идею про…»). kind fact — факт, " +
      "kind day — сводка дня, kind idea — идея из копилки; id бери из блока состояния, вслух не называй.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["fact", "day", "idea"], description: "fact — факт, day — сводка дня, idea — идея из копилки" },
        id: { type: "integer", minimum: 1, description: "id из блока состояния" },
      },
      required: ["kind", "id"],
      additionalProperties: false,
    },
  },
  {
    name: "save_idea",
    description:
      "Записать идею для блога в копилку, только когда блогер сам просит: «запомни идею…», «запиши в копилку…». " +
      "Текст — как сказал блогер. Ночью идеи становятся темами.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: { text: { type: "string", description: `Идея, ${IDEA_MIN}–${IDEA_MAX} символов` } },
      required: ["text"],
      additionalProperties: false,
    },
  },
];

export const MEMORY_TOOLS = new Set(MEMORY_TOOL_DEFS.map((t) => t.name));

export interface MemoryToolCtx {
  store: Store;
  userId: string;
}

const invalid = (why: string): ToolOutcome => ({ result: `INVALID_INPUT: ${why}`, isError: true, events: [] });
const said = (result: string, isError = false): ToolOutcome => ({ result, isError, events: [] });

function onlyKeys(input: unknown, keys: string[]): input is Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return false;
  const got = Object.keys(input).sort();
  return got.length === keys.length && [...keys].sort().every((k, i) => got[i] === k);
}

/** Spaces collapsed, quotes at the edges dropped. */
export const tidyFact = tidyPhrase;

export async function runMemoryTool(name: string, input: unknown, state: ToolState, ctx: MemoryToolCtx): Promise<ToolOutcome> {
  if (name === "remember") {
    if (!onlyKeys(input, ["text"])) return invalid("only the field text is allowed");
    if (typeof input.text !== "string") return invalid("text must be a string");
    const text = tidyFact(input.text);
    const len = [...text].length;
    if (len < FACT_MIN || len > FACT_MAX) return invalid(`text must be ${FACT_MIN}..${FACT_MAX} characters`);
    // §5: nothing is remembered while the blogger is in a hard moment.
    if (state.crisis) return said("Сейчас не запоминаем.", true);
    const r = await ctx.store.addMemoryFact(ctx.userId, text);
    if (r === "duplicate") return said("Это уже есть в памяти.");
    if (r === "full") return said(`Память полна (${FACTS_MAX} фактов): предложи блогеру удалить лишнее в настройках.`, true);
    return said(`Запомнила: «${text}».`);
  }
  if (name === "forget") {
    if (!onlyKeys(input, ["kind", "id"])) return invalid("only the fields kind and id are allowed");
    const { kind, id } = input;
    if (kind !== "fact" && kind !== "day" && kind !== "idea") return invalid("kind must be fact, day or idea");
    if (typeof id !== "number" || !Number.isInteger(id) || id < 1) return invalid("id must be a positive integer");
    const done = kind === "fact"
      ? await ctx.store.deleteMemoryFact(ctx.userId, id)
      : kind === "day"
      ? await ctx.store.deleteDaySummary(ctx.userId, id)
      : await ctx.store.deleteIdea(ctx.userId, id);
    return done ? said("Забыла.") : said("Такой записи нет.", true);
  }
  if (name === "save_idea") {
    // An idea is about the blog, not health: it is stored in the gentle mode too (pocket Efi §6).
    if (!onlyKeys(input, ["text"])) return invalid("only the field text is allowed");
    if (typeof input.text !== "string") return invalid("text must be a string");
    const r = await saveIdea(ctx.store, ctx.userId, input.text);
    if (!r.ok && r.code === "invalid") return invalid(`text must be ${IDEA_MIN}..${IDEA_MAX} characters`);
    if (!r.ok) return said(`В копилке уже ${IDEAS_MAX} идей: предложи блогеру удалить старые в «Сценариях».`, true);
    return said(r.duplicate ? "Эта идея уже в копилке." : "Записала в копилку.");
  }
  return said(`Неизвестный инструмент ${name}`, true);
}
