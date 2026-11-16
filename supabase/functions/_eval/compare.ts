// Model comparison (SPEC §12.3). One request per utterance and variant (no tool execution: only the first call
// counts); measures the share of correct first tool calls and the time to the first streamed token.
//   deno run -A _eval/compare.ts --yes     (live: costs about $0.3, only with the owner's yes)
// Haiku stays if it has at least 90 % correct calls; otherwise the owner decides from the table.
import { stateBlock, systemPrompt } from "../_shared/prompts.ts";
import type { ToolDef } from "../_shared/tools.ts";
import { CASES, EVAL_TOOLS } from "./cases.ts";
import type { EvalCase } from "./cases.ts";

export interface Variant {
  label: string;
  model: string;
  thinking: "disabled" | "adaptive" | "between_tools";
  effort: "low" | "medium" | "high";
}

// Sonnet 5.5 rejects thinking "disabled"; its thinking-off mode is "between_tools" (claude-api skill, 16.11.2026).
export const VARIANTS: Variant[] = [
  { label: "Haiku 5.5, размышления выключены", model: "claude-haiku-5-5", thinking: "disabled", effort: "low" },
  { label: "Haiku 5.5, адаптивные размышления", model: "claude-haiku-5-5", thinking: "adaptive", effort: "low" },
  { label: "Sonnet 5.5, без размышлений (between_tools)", model: "claude-sonnet-5-5", thinking: "between_tools", effort: "low" },
];

export interface Probe {
  /** First tool called, or null for a plain answer. */
  tool: string | null;
  input: unknown;
  firstTokenMs: number;
  /** First visible text (the short phrase before a tool call is what is heard first); null if the answer had none. */
  firstTextMs?: number | null;
  totalMs: number;
  inputTokens: number;
  outputTokens: number;
}

export type ProbeFn = (v: Variant, req: { system: { text: string; cache?: boolean }[]; text: string; tools: ToolDef[] }) => Promise<Probe>;

export function isCorrect(c: EvalCase, p: Probe): boolean {
  if (c.expect.length === 0) return p.tool === null;
  if (!p.tool || !c.expect.includes(p.tool)) return false;
  if (p.tool === "show_scene" && c.scene) {
    return typeof p.input === "object" && p.input !== null && (p.input as Record<string, unknown>).scene === c.scene;
  }
  return true;
}

const pct = (xs: number[], p: number) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
};

export interface VariantResult {
  variant: Variant;
  correct: number;
  total: number;
  p50: number;
  p90: number;
  /** First visible text, p50 over the answers that had text; null if none had. */
  textP50: number | null;
  /** Answers with a tool call that said something before it. */
  prefaced: number;
  withTool: number;
  misses: { text: string; expected: string; got: string }[];
  inputTokens: number;
  outputTokens: number;
}

export async function runComparison(probe: ProbeFn, variants = VARIANTS, cases = CASES): Promise<VariantResult[]> {
  const sys = systemPrompt("friendly");
  const state = stateBlock({
    profile: { assistant_name: "Эфи", display_name: "Айгерим", first_name: "Айгерим", niche: "еда и лайфстайл", timezone: "Asia/Bishkek" },
    facts: [],
    openScene: "today",
    now: new Date("2026-11-16T05:00:00Z"),
    voice: true,
  });
  const out: VariantResult[] = [];
  for (const v of variants) {
    const r: VariantResult = {
      variant: v, correct: 0, total: 0, p50: 0, p90: 0, textP50: null, prefaced: 0, withTool: 0, misses: [], inputTokens: 0, outputTokens: 0,
    };
    const ttft: number[] = [];
    const text: number[] = [];
    for (const c of cases) {
      const p = await probe(v, { system: [{ text: sys, cache: true }, { text: state }], text: c.text, tools: EVAL_TOOLS });
      r.total++;
      r.inputTokens += p.inputTokens;
      r.outputTokens += p.outputTokens;
      ttft.push(p.firstTokenMs);
      if (typeof p.firstTextMs === "number") text.push(p.firstTextMs);
      if (p.tool) {
        r.withTool++;
        if (typeof p.firstTextMs === "number") r.prefaced++;
      }
      if (isCorrect(c, p)) r.correct++;
      else {
        r.misses.push({
          text: c.text,
          expected: c.expect.length ? c.expect.join(" | ") + (c.scene ? ` (${c.scene})` : "") : "без инструмента",
          got: p.tool ? `${p.tool} ${JSON.stringify(p.input)}` : "без инструмента",
        });
      }
    }
    r.p50 = pct(ttft, 0.5);
    r.p90 = pct(ttft, 0.9);
    r.textP50 = text.length ? pct(text, 0.5) : null;
    out.push(r);
  }
  return out;
}

export function report(results: VariantResult[], date: string): string {
  const rows = results.map((r) =>
    `| ${r.variant.label} | ${r.correct} из ${r.total} (${Math.round((r.correct / r.total) * 100)}%) | ${r.p50} | ${r.p90} | ` +
    `${r.textP50 ?? "—"} | ${r.prefaced} из ${r.withTool} | ${r.inputTokens} / ${r.outputTokens} |`
  );
  const haiku = results.find((r) => r.variant.model === "claude-haiku-5-5" && r.variant.thinking === "disabled");
  const verdict = haiku && haiku.correct / haiku.total >= 0.9
    ? "Haiku 5.5 без размышлений набрал не меньше 90% верных вызовов: остаётся моделью разговора (SPEC §12.3)."
    : "Haiku 5.5 без размышлений набрал меньше 90%: решение за владельцем по таблице (SPEC §12.3).";
  const misses = results.map((r) =>
    `### ${r.variant.label}\n\n` + (r.misses.length ? r.misses.map((m) => `- «${m.text}»: ждали ${m.expected}, получили ${m.got}`).join("\n") : "Ошибок нет.")
  );
  return [
    `# Сравнение моделей разговора (SPEC §12.3)`,
    ``,
    `${date}. 30 реплик, по одному запросу на реплику: считается первый вызов инструмента. Набор и инструменты — \`supabase/functions/_eval/cases.ts\`.`,
    `«Первый токен» — первое событие потока (у размышлений это начало блока размышлений). «Первая фраза» — первый видимый текст: его блогер и слышит первым.`,
    ``,
    `| Вариант | Верные вызовы | Первый токен p50, мс | p90, мс | Первая фраза p50, мс | Фраза перед инструментом | Токены вход / выход |`,
    `|---|---|---|---|---|---|---|`,
    ...rows,
    ``,
    verdict,
    ``,
    `## Ошибки`,
    ``,
    ...misses,
    ``,
  ].join("\n");
}

// ------------------------------------------------------------------------------------------------
// Live run (Anthropic API): only from the command line, with --yes.

async function liveProbe(): Promise<ProbeFn> {
  const { default: Anthropic } = await import("npm:@anthropic-ai/sdk@1");
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new Error("ANTHROPIC_API_KEY is not set");
  const client = new Anthropic({ apiKey: key });
  return async (v, req) => {
    const started = performance.now();
    let first = -1;
    let firstText = -1;
    const stream = client.messages.stream({
      model: v.model,
      max_tokens: 700,
      system: req.system.map((s) => ({ type: "text" as const, text: s.text, ...(s.cache ? { cache_control: { type: "ephemeral" as const } } : {}) })),
      messages: [{ role: "user", content: req.text }],
      tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema, eager_input_streaming: true })),
      // between_tools is newer than some SDK typings: the cast keeps the documented request shape.
      thinking: { type: v.thinking } as Parameters<typeof client.messages.stream>[0]["thinking"],
      output_config: { effort: v.effort },
    });
    stream.on("streamEvent", (ev: { type: string }) => {
      if (first < 0 && (ev.type === "content_block_delta" || ev.type === "content_block_start")) first = performance.now() - started;
    });
    stream.on("text", () => {
      if (firstText < 0) firstText = performance.now() - started;
    });
    const msg = await stream.finalMessage();
    const use = msg.content.find((b: { type: string }) => b.type === "tool_use") as { name: string; input: unknown } | undefined;
    return {
      tool: use?.name ?? null,
      input: use?.input ?? null,
      firstTokenMs: Math.round(first < 0 ? performance.now() - started : first),
      firstTextMs: firstText < 0 ? null : Math.round(firstText),
      totalMs: Math.round(performance.now() - started),
      inputTokens: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0),
      outputTokens: msg.usage.output_tokens,
    };
  };
}

if (import.meta.main) {
  if (!Deno.args.includes("--yes")) {
    console.error("This run calls the Anthropic API and costs money (about $0.3). Run with --yes only on the owner's request.");
    Deno.exit(1);
  }
  // --stage2: Haiku with and without adaptive thinking on the stage 2 prompt (pre-tool phrase, ration tools), ~$0.2.
  const stage2 = Deno.args.includes("--stage2");
  const results = await runComparison(await liveProbe(), stage2 ? VARIANTS.filter((v) => v.model === "claude-haiku-5-5") : VARIANTS);
  const md = report(results, new Date().toISOString().slice(0, 10));
  const out = new URL(`../../../docs/stages/${stage2 ? "stage-2-models.md" : "stage-1-models.md"}`, import.meta.url);
  await Deno.writeTextFile(out, md);
  console.log(md);
}
