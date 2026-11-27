// Live competitor research (SPEC §4.9, §10.6). Costs money: only imported by the real functions, never by tests.
// Checked against the vendors' docs on 17.11.2026:
// - Apify actor apify/instagram-reel-scraper (pay-per-event: `reel` $0.0026 on the Free tier, `actor-start`
//   $0.001). Input {username[], resultsLimit (per profile), onlyPostsNewerThan, skipPinnedPosts}. maxItems does
//   not cap a pay-per-event actor, so the run is capped with maxTotalChargeUsd. API v2: POST /v2/actors/{id}/runs,
//   GET /v2/actor-runs/{id}, GET /v2/datasets/{id}/items?clean=true (a bare JSON array). Token in the
//   Authorization header, never in the URL.
// - ElevenLabs Scribe v3 by URL: POST /v1/speech-to-text, multipart {model_id, source_url}; billed by the whole
//   audio duration ($0.20 per hour). F-47 «first 90 seconds»: the text is cut by word timestamps.
// - Anthropic Message Batches: client.messages.batches.create/retrieve/results; half price; `fallbacks` and
//   `stream` are rejected inside a batch; output_config.format (json_schema) and adaptive thinking are allowed.
import Anthropic from "npm:@anthropic-ai/sdk@1";
import { env } from "./env.ts";
import { WriterError } from "./content.ts";
import {
  ANALYSIS_MODEL,
  ANALYSIS_SCHEMA,
  ANALYSIS_SYSTEM,
  analysisPrompt,
  apifyDate,
  ResearchError,
  TRANSCRIPT_SECONDS,
  validateAnalysis,
} from "./research.ts";
import { firstSeconds, parseApifyItems } from "./research.ts";
import type { Analysis, AnalysisInput, Analyzer, ApifyItem, Collector, CollectStatus, ScribeWord, UrlTranscriber } from "./research.ts";
import type { WriterResult } from "./content.ts";

// --- Apify -------------------------------------------------------------------------------------------

const APIFY = "https://api.apify.com/v2";
const ACTOR = "apify~instagram-reel-scraper";
/** Free-tier price per `reel` event and per run; the cap below allows for the start and a 20 % margin. */
const APIFY_REEL_USD = 0.0026;
const APIFY_START_USD = 0.001;
const APIFY_TIMEOUT_SEC = 900;
const ITEM_FIELDS = [
  "id", "shortCode", "url", "caption", "timestamp", "ownerUsername", "inputUrl", "videoDuration",
  "videoPlayCount", "igPlayCount", "videoViewCount", "likesCount", "commentsCount", "videoUrl", "audioUrl",
  "error", "errorDescription",
].join(",");

async function vendorError(what: string, res: Response): Promise<ResearchError> {
  const body = await res.text().catch(() => "");
  // The status and the vendor message only: the request carries the token in a header, never echoed.
  return new ResearchError(`${what} ${res.status} ${body.slice(0, 300)}`);
}

export function createLiveCollector(): Collector {
  const headers = () => ({ Authorization: `Bearer ${env("APIFY_TOKEN")}`, "Content-Type": "application/json" });

  async function getRun(runId: string): Promise<{ status: string; defaultDatasetId: string; chargedEventCounts?: Record<string, number> }> {
    const res = await fetch(`${APIFY}/actor-runs/${encodeURIComponent(runId)}`, { headers: headers() });
    if (!res.ok) throw await vendorError("apify run", res);
    return ((await res.json()) as { data: { status: string; defaultDatasetId: string; chargedEventCounts?: Record<string, number> } }).data;
  }

  return {
    async start(input) {
      const total = input.perAccount * input.usernames.length;
      const cap = Math.ceil(((total * APIFY_REEL_USD + APIFY_START_USD) * 1.2 + 0.01) * 100) / 100;
      const qs = new URLSearchParams({ timeout: String(APIFY_TIMEOUT_SEC), maxTotalChargeUsd: cap.toFixed(2) });
      const body: Record<string, unknown> = {
        username: input.usernames,
        resultsLimit: input.perAccount,
        skipPinnedPosts: true,
        includeTranscript: false, // our own transcripts are ~14× cheaper (§10.5)
        includeDownloadedVideo: false,
      };
      // The actor reads the date in UTC and accepts `YYYY-MM-DDTHH:MM:SSZ`, not a `+00:00` offset.
      const since = input.newerThan ? apifyDate(input.newerThan) : null;
      if (since) body.onlyPostsNewerThan = since;
      const res = await fetch(`${APIFY}/actors/${ACTOR}/runs?${qs}`, { method: "POST", headers: headers(), body: JSON.stringify(body) });
      if (!res.ok) throw await vendorError("apify start", res);
      const data = ((await res.json()) as { data: { id: string } }).data;
      return { runId: data.id };
    },
    async status(runId): Promise<CollectStatus> {
      const s = (await getRun(runId)).status;
      if (s === "SUCCEEDED") return "succeeded";
      if (s === "READY" || s === "RUNNING") return "running";
      return "failed"; // FAILED, TIMING-OUT, TIMED-OUT, ABORTING, ABORTED
    },
    async result(runId, usernames) {
      const run = await getRun(runId);
      const qs = new URLSearchParams({ clean: "true", format: "json", fields: ITEM_FIELDS });
      const res = await fetch(`${APIFY}/datasets/${encodeURIComponent(run.defaultDatasetId)}/items?${qs}`, { headers: headers() });
      if (!res.ok) throw await vendorError("apify items", res);
      const items = (await res.json()) as ApifyItem[];
      const parsed = parseApifyItems(items, usernames);
      const billed = run.chargedEventCounts?.reel ?? parsed.reels.length;
      return { ...parsed, billed };
    },
  };
}

// --- Scribe by URL --------------------------------------------------------------------------------------

const ELEVEN = "https://api.elevenlabs.io/v1";
const STT_MODEL = "scribe_v3";

export function createLiveTranscriber(): UrlTranscriber {
  return {
    async transcribeUrl(url, durationSec) {
      const form = new FormData();
      form.set("model_id", STT_MODEL);
      form.set("source_url", url);
      form.set("tag_audio_events", "false");
      form.set("timestamps_granularity", "word");
      let res: Response;
      try {
        res = await fetch(`${ELEVEN}/speech-to-text`, { method: "POST", headers: { "xi-api-key": env("ELEVENLABS_API_KEY") }, body: form });
      } catch (e) {
        throw new ResearchError(`stt network: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!res.ok) throw await vendorError("stt", res);
      const data = (await res.json()) as { text?: string; words?: ScribeWord[]; language_code?: string; audio_duration_secs?: number };
      // Billed by the whole audio, not by the 90 seconds we keep.
      const seconds = Math.ceil(data.audio_duration_secs ?? durationSec ?? TRANSCRIPT_SECONDS);
      return { text: firstSeconds(data.text ?? "", data.words, TRANSCRIPT_SECONDS), lang: data.language_code ?? null, seconds };
    },
  };
}

// --- the analysis through Message Batches ------------------------------------------------------------------

export const ANALYSIS_MAX_TOKENS = 32000;
const CUSTOM_ID = "analysis";

export function createLiveAnalyzer(): Analyzer {
  let client: Anthropic | null = null;
  const api = () => (client ??= new Anthropic({ apiKey: env("ANTHROPIC_API_KEY") }));

  return {
    async submit(input: AnalysisInput) {
      const params = {
        model: ANALYSIS_MODEL,
        max_tokens: ANALYSIS_MAX_TOKENS,
        thinking: { type: "adaptive" },
        output_config: { effort: "high", format: { type: "json_schema", schema: ANALYSIS_SCHEMA } },
        system: ANALYSIS_SYSTEM,
        messages: [{ role: "user", content: analysisPrompt(input) }],
      };
      let batch: Anthropic.Messages.MessageBatch;
      try {
        // output_config is newer than some SDK typings: the cast keeps the documented shape.
        batch = await api().messages.batches.create({
          requests: [{ custom_id: CUSTOM_ID, params: params as unknown as Anthropic.Messages.MessageCreateParamsNonStreaming }],
        });
      } catch (e) {
        throw new WriterError(e instanceof Error ? e.message : String(e));
      }
      return { batchId: batch.id };
    },
    async poll(batchId) {
      const b = await api().messages.batches.retrieve(batchId);
      return b.processing_status === "ended" ? "ended" : "in_progress";
    },
    async result(batchId, allowed): Promise<WriterResult<Analysis>> {
      let item: Anthropic.Messages.MessageBatchIndividualResponse | null = null;
      for await (const r of await api().messages.batches.results(batchId)) if (r.custom_id === CUSTOM_ID) item = r;
      if (!item) throw new WriterError("no analysis in the batch");
      const res = item.result;
      if (res.type === "errored") throw new WriterError(`batch item errored: ${res.error.error.type} ${res.error.error.message}`.slice(0, 300));
      if (res.type !== "succeeded") throw new WriterError(`batch item ${res.type}`);
      const msg = res.message;
      if (msg.stop_reason === "refusal") throw new WriterError("the model declined");
      if (msg.stop_reason === "max_tokens") throw new WriterError("the answer was cut at max_tokens");
      const text = msg.content.filter((b): b is Anthropic.Messages.TextBlock => b.type === "text").map((b) => b.text).join("");
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new WriterError("the answer is not JSON");
      }
      return {
        value: validateAnalysis(json, allowed),
        model: msg.model,
        usage: {
          input_tokens: msg.usage.input_tokens,
          output_tokens: msg.usage.output_tokens,
          cache_read_input_tokens: msg.usage.cache_read_input_tokens ?? 0,
          cache_creation_input_tokens: msg.usage.cache_creation_input_tokens ?? 0,
        },
      };
    },
  };
}

