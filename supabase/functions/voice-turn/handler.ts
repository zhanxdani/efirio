// POST multipart (or JSON) -> text/event-stream (SPEC §9.3). Stage 0: text mode only.
// Order: JWT -> limits -> context -> Claude loop with tools -> messages -> usage -> done.
// TODO(spec): audio, frame, mode=shoot and `event` (job_done, session_start) arrive in stages 1 and 3.
import { corsHeaders, fail, preflight } from "../_shared/cors.ts";
import type { AssistantBlock, LlmClient, LlmMessage, ToolUseBlock, UserBlock } from "../_shared/claude.ts";
import { LlmError } from "../_shared/claude.ts";
import { checkLimits, voiceSecondsLeft } from "../_shared/limits.ts";
import { stateBlock, systemPrompt } from "../_shared/prompts.ts";
import { isScene } from "../_shared/scenes.ts";
import { SentenceSplitter, sseResponse } from "../_shared/sse.ts";
import type { Send } from "../_shared/sse.ts";
import type { Store } from "../_shared/store.ts";
import { runTool, TOOL_DEFS } from "../_shared/tools.ts";
import type { ToolState } from "../_shared/tools.ts";
import { recordLlmUsage } from "../_shared/usage.ts";
import type { TokenUsage } from "../_shared/usage.ts";

export const MAX_TEXT = 500;
export const MAX_TOOL_ROUNDS = 4;
export const TURN_BUDGET_MS = 20_000;
export const HISTORY_LIMIT = 12;
export const MAX_TOKENS = 700;
const REFUSAL_TEXT = "С этим не помогу.";

export interface VoiceDeps {
  store: Store;
  llm: LlmClient;
  model: string;
  /** Verifies the user JWT and returns the user id, or null. */
  authenticate: (req: Request) => Promise<string | null>;
  now: () => Date;
}

interface TurnInput {
  text: string | null;
  hasAudio: boolean;
  hasEvent: boolean;
  scene: string | null;
}

async function readInput(req: Request): Promise<TurnInput> {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const b = (await req.json()) as Record<string, unknown>;
    return {
      text: typeof b.text === "string" ? b.text : null,
      hasAudio: false,
      hasEvent: b.event !== undefined,
      scene: typeof b.scene === "string" ? b.scene : null,
    };
  }
  const form = await req.formData();
  const text = form.get("text");
  const scene = form.get("scene");
  return {
    text: typeof text === "string" ? text : null,
    hasAudio: form.get("audio") !== null,
    hasEvent: form.get("event") !== null,
    scene: typeof scene === "string" ? scene : null,
  };
}

export async function handleVoiceTurn(req: Request, deps: VoiceDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);

  const userId = await deps.authenticate(req);
  if (!userId) return fail("unauthorized", "sign in first", 401);
  const profile = await deps.store.getProfileById(userId);
  if (!profile) return fail("no_profile", "profile not found", 403);
  if (profile.status === "blocked") return fail("blocked", "access is closed", 403);

  let input: TurnInput;
  try {
    input = await readInput(req);
  } catch {
    return fail("bad_request", "malformed body");
  }

  return sseResponse(async (send) => {
    const startedAt = Date.now();
    const sendError = (code: string, extra: Record<string, unknown> = {}) => send("error", { code, ...extra });

    if (input.hasAudio) return sendError("stt_failed", { message: "voice is not enabled yet" });
    if (input.hasEvent) {
      send("done", { message_id: null, timings: {}, voice_seconds_left: await voiceSecondsLeft(deps.store, userId) });
      return;
    }
    const text = (input.text ?? "").trim();
    if (text.length > MAX_TEXT) return sendError("too_long");
    if ([...text].length < 2) return sendError("empty"); // F-22: noise never reaches the model

    const limit = await checkLimits(deps.store, profile, "text", deps.now());
    if (!limit.ok) return sendError(limit.code, limit.until ? { until: limit.until } : {});

    await deps.store.patchProfile(userId, { last_seen_at: deps.now().toISOString() }).catch(() => {});

    const [history, facts, settings] = await Promise.all([
      deps.store.recentMessages(userId, HISTORY_LIMIT),
      deps.store.memoryFacts(userId),
      deps.store.getSettings(),
    ]);
    const system = [
      { text: systemPrompt(profile.tone), cache: true },
      {
        text: stateBlock({ profile, facts, openScene: isScene(input.scene) ? input.scene : null, now: deps.now() }),
      },
    ];
    const messages: LlmMessage[] = history.map((m): LlmMessage =>
      m.role === "user" ? { role: "user", content: m.text } : { role: "assistant", content: [{ type: "text", text: m.text }] }
    );
    messages.push({ role: "user", content: text });

    const toolState: ToolState = { sceneShown: null };
    const toolLog: { name: string; ok: boolean }[] = [];
    const usage: TokenUsage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const spoken: string[] = [];
    let seq = 0;
    let firstTokenMs: number | null = null;

    const emitSay = (sentence: string) => {
      spoken.push(sentence);
      // TODO(spec): id is null in text mode: nothing is queued for tts (tts_queue is for voice sessions, stage 1).
      send("say", { id: null, seq: seq++, text: sentence });
    };

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const left = TURN_BUDGET_MS - (Date.now() - startedAt);
        if (left <= 0) throw new LlmError("turn time budget exhausted");
        const splitter = new SentenceSplitter();
        const result = await deps.llm.stream({
          model: deps.model,
          system,
          messages,
          tools: TOOL_DEFS,
          maxTokens: MAX_TOKENS,
          signal: AbortSignal.timeout(left),
        }, (delta) => {
          if (firstTokenMs === null) firstTokenMs = Date.now() - startedAt;
          for (const s of splitter.push(delta)) emitSay(s);
        });
        for (const s of splitter.flush()) emitSay(s);

        usage.input_tokens += result.usage.input_tokens;
        usage.output_tokens += result.usage.output_tokens;
        usage.cache_read_input_tokens = (usage.cache_read_input_tokens ?? 0) + (result.usage.cache_read_input_tokens ?? 0);
        usage.cache_creation_input_tokens = (usage.cache_creation_input_tokens ?? 0) + (result.usage.cache_creation_input_tokens ?? 0);

        // stop_reason first (SPEC §12.2): never run tools from a refused or truncated turn.
        if (result.stopReason === "refusal") {
          emitSay(REFUSAL_TEXT);
          break;
        }
        const toolUses = result.content.filter((b): b is ToolUseBlock => b.type === "tool_use");
        if (result.stopReason === "max_tokens" && toolUses.length > 0) throw new LlmError("tool input truncated at max_tokens");
        if (toolUses.length === 0) break;

        messages.push({ role: "assistant", content: result.content as AssistantBlock[] });
        const results: UserBlock[] = [];
        for (const use of toolUses) {
          const out = runTool(use.name, use.input, toolState);
          toolLog.push({ name: use.name, ok: !out.isError });
          for (const ev of out.events) send(ev.type, ev.data);
          results.push({ type: "tool_result", tool_use_id: use.id, content: out.result, is_error: out.isError });
        }
        messages.push({ role: "user", content: results });
      }
    } catch (e) {
      if (!(e instanceof LlmError) && !(e instanceof DOMException)) throw e;
      console.error("voice-turn llm", e instanceof Error ? e.message : e);
      // The tokens of a failed turn were still spent: count them.
      if (usage.input_tokens + usage.output_tokens > 0) {
        await recordLlmUsage(deps.store, userId, "llm_live", deps.model, usage, settings.prices).catch(() => {});
      }
      return sendError("llm_failed");
    }

    const reply = spoken.join(" ").trim() || "Готово.";
    if (spoken.length === 0) emitSay(reply);

    await recordLlmUsage(deps.store, userId, "llm_live", deps.model, usage, settings.prices);
    const timings = { llm_first_ms: firstTokenMs ?? 0, total_ms: Date.now() - startedAt };
    await deps.store.insertMessage({ user_id: userId, role: "user", text, via: "text" });
    const messageId = await deps.store.insertMessage({
      user_id: userId,
      role: "assistant",
      text: reply,
      via: "text",
      scene: toolState.sceneShown,
      tools: toolLog.length ? toolLog : null,
      timings,
    });
    send("done", { message_id: messageId, timings, voice_seconds_left: await voiceSecondsLeft(deps.store, userId) });
  }, corsHeaders());
}

export type { Send };
