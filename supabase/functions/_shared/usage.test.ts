import { assertAlmostEquals, assertEquals, assertThrows } from "jsr:@std/assert@1";
import { capLevel, llmCostUsd, recordLlmUsage, sttCostUsd, ttsCostUsd } from "./usage.ts";
import { DEFAULT_PRICES, MemoryStore } from "./testing.ts";

Deno.test("Haiku 5.5 cost: $0.10 in / $0.50 out per 1M tokens", () => {
  // 1M in + 1M out = 0.60
  assertAlmostEquals(llmCostUsd(DEFAULT_PRICES, "claude-haiku-5-5", { input_tokens: 1_000_000, output_tokens: 1_000_000 }), 0.6, 1e-9);
  // a typical chat turn: 800 in, 60 out
  assertAlmostEquals(llmCostUsd(DEFAULT_PRICES, "claude-haiku-5-5", { input_tokens: 800, output_tokens: 60 }), 0.00011, 1e-9);
});

Deno.test("cache reads and writes are priced separately", () => {
  const cost = llmCostUsd(DEFAULT_PRICES, "claude-haiku-5-5", {
    input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 1_000_000,
  });
  assertAlmostEquals(cost, 0.01 + 0.125, 1e-9);
});

Deno.test("Opus 5.5 via Batches costs half", () => {
  const u = { input_tokens: 1_000_000, output_tokens: 1_000_000 };
  const full = llmCostUsd(DEFAULT_PRICES, "claude-opus-5-5", u);
  assertAlmostEquals(full, 24, 1e-9);
  assertAlmostEquals(llmCostUsd(DEFAULT_PRICES, "claude-opus-5-5", u, true), 12, 1e-9);
});

Deno.test("an unknown model has no silent price", () => {
  assertThrows(() => llmCostUsd(DEFAULT_PRICES, "claude-unknown", { input_tokens: 1, output_tokens: 1 }), Error, "no price");
});

Deno.test("stt and tts costs", () => {
  assertAlmostEquals(sttCostUsd(DEFAULT_PRICES, 60), 0.0034, 1e-9);
  assertAlmostEquals(ttsCostUsd(DEFAULT_PRICES, 1000), 0.04, 1e-9);
});

Deno.test("capLevel: 0, 50, 80, 100 and a zero cap", () => {
  assertEquals(capLevel(0, 30), 0);
  assertEquals(capLevel(14.99, 30), 0);
  assertEquals(capLevel(15, 30), 50);
  assertEquals(capLevel(24, 30), 80);
  assertEquals(capLevel(30, 30), 100);
  assertEquals(capLevel(1, 0), 100);
});

Deno.test("recordLlmUsage writes a usage event with units and cost", async () => {
  const store = new MemoryStore();
  const cost = await recordLlmUsage(store, "u1", "llm_live", "claude-haiku-5-5", { input_tokens: 1000, output_tokens: 100 }, DEFAULT_PRICES);
  assertEquals(store.usage.length, 1);
  assertEquals(store.usage[0]!.kind, "llm_live");
  assertEquals(store.usage[0]!.units.in, 1000);
  assertEquals(store.usage[0]!.cost_usd, cost);
  assertAlmostEquals(cost, 0.00015, 1e-9);
});
