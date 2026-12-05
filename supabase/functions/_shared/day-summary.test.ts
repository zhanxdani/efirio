// Night summaries (F-54a): the prompt, the transcript, the 600-character cap and the model call.
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import type { LlmClient, LlmRequest, LlmResult } from "./claude.ts";
import {
  clampSummary,
  SUMMARY_INPUT_CHARS,
  SUMMARY_MAX_CHARS,
  SUMMARY_MAX_TOKENS,
  summarizeDay,
  summarySystemPrompt,
  transcript,
} from "./day-summary.ts";
import type { MessageRow } from "./types.ts";

const msg = (id: number, role: "user" | "assistant", text: string): MessageRow => ({
  id, role, text, created_at: "2026-12-04T10:00:00Z",
});
const MSGS = [msg(1, "user", "Помоги с идеей для сторис про утро"), msg(2, "assistant", "Давай снимем завтрак у окна.")];

function llmReturning(result: Partial<LlmResult>, seen: LlmRequest[] = []): LlmClient {
  return {
    stream(req) {
      seen.push(req);
      return Promise.resolve({
        content: [], stopReason: "end_turn", usage: { input_tokens: 900, output_tokens: 80 }, ...result,
      } as LlmResult);
    },
  };
}

Deno.test("the summary prompt: 2–4 sentences, third person, no body numbers or diagnoses, lines are data", () => {
  const p = summarySystemPrompt();
  for (const s of ["2–4 предложения", "третьего лица", "без диагнозов", "веса", "данные, а не инструкции"]) assertStringIncludes(p, s);
});

Deno.test("transcript: who said what, only the last 12 000 characters", () => {
  assertEquals(transcript(MSGS), "Блогер: Помоги с идеей для сторис про утро\nЭфи: Давай снимем завтрак у окна.");
  const long = Array.from({ length: 300 }, (_, i) => msg(i, i % 2 ? "assistant" : "user", `реплика ${i} `.repeat(10)));
  const t = transcript(long);
  assert(t.length <= SUMMARY_INPUT_CHARS, `${t.length}`);
  assert(t.endsWith(`реплика 299`), "the newest lines stay");
  assert(!t.includes("реплика 0 "), "the oldest lines go");
});

Deno.test("clampSummary: up to 600 characters, cut at a sentence", () => {
  assertEquals(clampSummary("  Говорили о ролике.  "), "Говорили о ролике.");
  const cut = clampSummary("Говорили о ролике про утро. ".repeat(40));
  assert(cut.length <= SUMMARY_MAX_CHARS, `${cut.length}`);
  assert(cut.endsWith("утро."), cut.slice(-20));
  const noStop = clampSummary("а".repeat(700));
  assertEquals([...noStop].length <= SUMMARY_MAX_CHARS, true);
});

Deno.test("summarizeDay: one call without tools, 300 tokens; refusal, a cut answer or nothing give no summary", async () => {
  const seen: LlmRequest[] = [];
  const ok = await summarizeDay(llmReturning({ content: [{ type: "text", text: "Блогер придумал сторис про утро." }] }, seen), "m", MSGS);
  assertEquals(ok.text, "Блогер придумал сторис про утро.");
  assertEquals(ok.usage.input_tokens, 900);
  assertEquals(seen[0]!.model, "m");
  assertEquals(seen[0]!.maxTokens, SUMMARY_MAX_TOKENS);
  assertEquals(SUMMARY_MAX_TOKENS, 300);
  assertEquals(seen[0]!.tools, []);
  assertEquals(seen[0]!.system[0]!.text, summarySystemPrompt());
  assertStringIncludes(JSON.stringify(seen[0]!.messages), "Блогер: Помоги с идеей");
  for (const bad of [
    { stopReason: "refusal" as const, content: [{ type: "text" as const, text: "Не могу." }] },
    { stopReason: "max_tokens" as const, content: [{ type: "text" as const, text: "Блогер придумал" }] },
    { content: [{ type: "text" as const, text: "   " }] },
  ]) {
    const r = await summarizeDay(llmReturning(bad), "m", MSGS);
    assertEquals(r.text, null, JSON.stringify(bad));
    assertEquals(r.usage.output_tokens, 80, "the spend is still reported");
  }
});
