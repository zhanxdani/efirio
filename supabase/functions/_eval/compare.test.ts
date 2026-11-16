import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { CASES, EVAL_TOOLS } from "./cases.ts";
import { isCorrect, report, runComparison, VARIANTS } from "./compare.ts";
import type { ProbeFn } from "./compare.ts";

Deno.test("the set has 30 utterances and every expected tool exists", () => {
  assertEquals(CASES.length, 30);
  const names = new Set(EVAL_TOOLS.map((t) => t.name));
  for (const c of CASES) for (const e of c.expect) assert(names.has(e), e);
  assertEquals(names.size, EVAL_TOOLS.length); // no duplicates
});

Deno.test("scoring: the right tool, the right scene, or no tool when none is expected", () => {
  const p = (tool: string | null, input: unknown = {}) => ({ tool, input, firstTokenMs: 1, totalMs: 1, inputTokens: 0, outputTokens: 0 });
  const camera = CASES.find((c) => c.scene === "camera")!;
  assert(isCorrect(camera, p("show_scene", { scene: "camera" })));
  assert(!isCorrect(camera, p("show_scene", { scene: "today" })));
  const hello = CASES.find((c) => c.expect.length === 0)!;
  assert(isCorrect(hello, p(null)));
  assert(!isCorrect(hello, p("get_today")));
});

Deno.test("a dry run with a fake model: every variant gets a row, the verdict follows the 90 % rule", async () => {
  // A perfect fake for Haiku-off, a lazy one (never calls tools) for the others.
  const probe: ProbeFn = (v, req) => {
    const c = CASES.find((x) => x.text === req.text)!;
    const perfect = v.model === "claude-haiku-5-5" && v.thinking === "disabled";
    const tool = perfect ? (c.expect[0] ?? null) : null;
    assertStringIncludes(req.system[0]!.text, "Пользуйся инструментами из списка.");
    return Promise.resolve({ tool, input: c.scene ? { scene: c.scene } : {}, firstTokenMs: 500, totalMs: 900, inputTokens: 10, outputTokens: 2 });
  };
  const results = await runComparison(probe);
  assertEquals(results.length, VARIANTS.length);
  assertEquals(results[0]!.correct, 30);
  assertEquals(results[1]!.correct, 4); // only the four "no tool" cases
  const md = report(results, "2026-11-16");
  assertStringIncludes(md, "остаётся моделью разговора");
  assertStringIncludes(md, "| Haiku 5.5, размышления выключены | 30 из 30 (100%) | 500 | 500 | — | 0 из 26 |");
});
