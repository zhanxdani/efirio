// Cost accounting (SPEC §10.5). Prices come from app_settings.prices, so they are edited without a release.
import type { Store } from "./store.ts";
import type { ModelPrice, Prices, UsageKind } from "./types.ts";

export interface TokenUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

function modelPrice(prices: Prices, model: string): ModelPrice {
  const p = prices[model];
  if (!p || typeof p === "number") throw new Error(`no price for model ${model} in app_settings.prices`);
  return p;
}

function num(prices: Prices, key: string): number {
  const v = prices[key];
  if (typeof v !== "number") throw new Error(`no price ${key} in app_settings.prices`);
  return v;
}

/** USD for one model call. Prices are per 1M tokens; `batch` applies the Batches discount. */
export function llmCostUsd(prices: Prices, model: string, u: TokenUsage, batch = false): number {
  const p = modelPrice(prices, model);
  const factor = batch ? (p.batch_factor ?? 0.5) : 1;
  const cost = (u.input_tokens * p.in +
    u.output_tokens * p.out +
    (u.cache_read_input_tokens ?? 0) * p.cache_read +
    (u.cache_creation_input_tokens ?? 0) * p.cache_write) / 1e6;
  return round6(cost * factor);
}

export function sttCostUsd(prices: Prices, seconds: number): number {
  return round6((seconds / 60) * num(prices, "stt_per_min"));
}

export function ttsCostUsd(prices: Prices, chars: number): number {
  return round6((chars / 1000) * num(prices, "tts_per_1k_chars"));
}

/** 0, 50, 80 or 100: the notification level the monthly spend has reached (SPEC §4.12). */
export function capLevel(spent: number, cap: number): 0 | 50 | 80 | 100 {
  if (cap <= 0 || spent >= cap) return 100;
  const pct = (spent / cap) * 100;
  return pct >= 80 ? 80 : pct >= 50 ? 50 : 0;
}

export async function recordLlmUsage(
  store: Store,
  userId: string | null,
  kind: Extract<UsageKind, "llm_live" | "llm_scripts" | "llm_research">,
  model: string,
  usage: TokenUsage,
  prices: Prices,
  batch = false,
): Promise<number> {
  const cost = llmCostUsd(prices, model, usage, batch);
  await store.addUsage({
    user_id: userId,
    kind,
    units: {
      in: usage.input_tokens,
      out: usage.output_tokens,
      cache_read: usage.cache_read_input_tokens ?? 0,
      cache_write: usage.cache_creation_input_tokens ?? 0,
    },
    cost_usd: cost,
  });
  return cost;
}
