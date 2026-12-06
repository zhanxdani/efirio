// POST multipart (or JSON) -> text/event-stream (SPEC §9.3).
// Order: JWT -> limits -> recognition (voice) -> context -> Claude loop with tools -> messages -> usage -> done.
// Voice turns put every spoken sentence into tts_queue; the client fetches the audio from `tts` by id (§7.1, §9.4).
// mode=shoot (F-43): only recognition and the command search, the model is never called and nothing is spoken.
// event job_done (§7.5): a fixed short line and the scene, no model call.
// idea=1 (pocket Efi §6): the phrase goes to the idea bank as said; no model, nothing spoken, event `idea`.
import { corsHeaders, fail, preflight } from "../_shared/cors.ts";
import type { ScriptWriter } from "../_shared/content.ts";
import { contentLine, jobDoneLine, scriptsView, todayView } from "../_shared/content-service.ts";
import type { ContentCtx } from "../_shared/content-service.ts";
import { alignPhrase, matchCommand } from "../_shared/shoot.ts";
import { normalizeWord, scriptWords } from "../_shared/script-words.ts";
import type { Analyzer, Collector, UrlTranscriber } from "../_shared/research.ts";
import type { Tg } from "../_shared/telegram.ts";
import type { AssistantBlock, LlmClient, LlmMessage, ToolUseBlock, UserBlock } from "../_shared/claude.ts";
import { LlmError } from "../_shared/claude.ts";
import { decideLimits, shootSecondsLeft, voiceSecondsLeft } from "../_shared/limits.ts";
import type { LimitKind } from "../_shared/limits.ts";
import { SUMMARIES_IN_CONTEXT, SUMMARY_KEEP_DAYS } from "../_shared/day-summary.ts";
import { stateBlock, systemPrompt } from "../_shared/prompts.ts";
import { clipIdea, IDEAS_IN_STATE, saveIdea } from "../_shared/ideas.ts";
import { addDays, localDay } from "../_shared/ration.ts";
import { loadView, pauseCoaching, rationLine } from "../_shared/ration-service.ts";
import type { RationCtx } from "../_shared/ration-service.ts";
import { crisisActive, detectRisk, guardSentence, RISK_LABEL } from "../_shared/safety.ts";
import { isScene } from "../_shared/scenes.ts";
import { SpeechError } from "../_shared/speech.ts";
import type { SttProvider } from "../_shared/speech.ts";
import { SentenceSplitter, sseResponse } from "../_shared/sse.ts";
import type { Send } from "../_shared/sse.ts";
import type { Store } from "../_shared/store.ts";
import type { Profile } from "../_shared/types.ts";
import { executeTool, TOOL_DEFS } from "../_shared/tools.ts";
import type { ToolState } from "../_shared/tools.ts";
import { recordLlmUsage, sttCostUsd } from "../_shared/usage.ts";
import { voiceIdFor } from "../_shared/voices.ts";
import type { TokenUsage } from "../_shared/usage.ts";
import { isJpeg, parseWav } from "../_shared/wav.ts";

export const MAX_TEXT = 500;
/** The highest prompter word index accepted from the studio (a script has far fewer words). */
export const MAX_POS = 10_000;
export const MAX_TOOL_ROUNDS = 4;
export const TURN_BUDGET_MS = 20_000;
export const HISTORY_LIMIT = 20;
export const MAX_TOKENS = 700;
export const MAX_AUDIO_BYTES = 1_500_000; // SPEC §9.3: WAV up to 1.5 MB
export const MAX_AUDIO_SECONDS = 30;
export const MIN_AUDIO_SECONDS = 0.2;
export const MAX_FRAME_BYTES = 150_000; // JPEG up to 150 KB
export const STT_TIMEOUT_MS = 10_000;
/** Speech rate used to count synthesized audio against the voice limit (SPEC §10.4). */
export const TTS_CHARS_PER_SECOND = 15;
const REFUSAL_TEXT = "С этим не помогу.";

export interface VoiceDeps {
  store: Store;
  llm: LlmClient;
  stt: SttProvider;
  model: string;
  /** Verifies the user JWT and returns the user id, or null. */
  authenticate: (req: Request) => Promise<string | null>;
  now: () => Date;
  /** Topics and scripts (stage 3). */
  writer: ScriptWriter;
  tg: Tg;
  /** Work that continues after the response (EdgeRuntime.waitUntil); tests collect it. */
  background: (p: Promise<unknown>) => void;
  /** Competitor research (stage 4); without it the research tools answer «недоступен». */
  research?: ResearchServices;
}

export interface ResearchServices {
  collector: Collector;
  transcriber: UrlTranscriber;
  analyzer: Analyzer;
  ownerIds: number[];
}

export interface TurnEvent {
  event: string;
  job_id?: number;
  /** The voice session is on: the line is spoken. */
  voice?: boolean;
}

interface TurnInput {
  text: string | null;
  audio: Uint8Array | null;
  frame: Uint8Array | null;
  event: TurnEvent | null;
  scene: string | null;
  mode: "talk" | "shoot";
  /** The script in the teleprompter (mode=shoot): «снято» marks it shot. */
  scriptId: number | null;
  /** The word the studio prompter is at (mode=shoot): the phrase is looked for around it (alignPhrase). */
  pos: number | null;
  /** The idea screen (pocket Efi §6): the phrase is stored in the idea bank as said, without the model. */
  idea: boolean;
  /** Tests only (SERVICES_MODE=mock): what the mock recognizer "hears". */
  testTranscript: string | null;
}

async function fileBytes(v: FormDataEntryValue | null): Promise<Uint8Array | null> {
  if (v === null || typeof v === "string") return null;
  return new Uint8Array(await v.arrayBuffer());
}

function parseEvent(v: unknown): TurnEvent | null {
  let o = v;
  if (typeof v === "string") {
    try {
      o = JSON.parse(v);
    } catch {
      return { event: v };
    }
  }
  if (typeof o !== "object" || o === null) return null;
  const r = o as Record<string, unknown>;
  if (typeof r.event !== "string") return null;
  return {
    event: r.event,
    job_id: typeof r.job_id === "number" && Number.isInteger(r.job_id) ? r.job_id : undefined,
    voice: r.voice === true,
  };
}

const intOrNull = (v: unknown) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
};

/** A word index in the studio prompter: 0 is valid. */
const posOrNull = (v: unknown) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_POS ? n : null;
};

async function readInput(req: Request): Promise<TurnInput> {
  const rawHint = req.headers.get("x-mock-transcript");
  const testTranscript = rawHint === null ? null : decodeURIComponent(rawHint);
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const b = (await req.json()) as Record<string, unknown>;
    return {
      text: typeof b.text === "string" ? b.text : null,
      audio: null,
      frame: null,
      event: b.event !== undefined ? parseEvent(b.event === null ? null : (typeof b.event === "object" ? b.event : b)) : null,
      scene: typeof b.scene === "string" ? b.scene : null,
      mode: b.mode === "shoot" ? "shoot" : "talk",
      scriptId: intOrNull(b.script_id),
      pos: posOrNull(b.pos),
      idea: b.idea === true,
      testTranscript,
    };
  }
  const form = await req.formData();
  const text = form.get("text");
  const scene = form.get("scene");
  const event = form.get("event");
  return {
    text: typeof text === "string" ? text : null,
    audio: await fileBytes(form.get("audio")),
    frame: await fileBytes(form.get("frame")),
    event: event !== null ? parseEvent(event) : null,
    scene: typeof scene === "string" ? scene : null,
    mode: form.get("mode") === "shoot" ? "shoot" : "talk",
    scriptId: intOrNull(form.get("script_id")),
    pos: posOrNull(form.get("pos")),
    idea: form.get("idea") === "1",
    testTranscript,
  };
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function handleVoiceTurn(req: Request, deps: VoiceDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);

  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_AUDIO_BYTES + MAX_FRAME_BYTES + 64_000) return fail("too_long", "request is too large", 413);

  // The body is read while the JWT is checked (SPEC N-1: every round trip before the first sound counts).
  const inputP = readInput(req).then((i) => i, () => null);
  const userId = await deps.authenticate(req);
  if (!userId) return fail("unauthorized", "sign in first", 401);
  const [profile, input] = await Promise.all([deps.store.getProfileById(userId), inputP]);
  if (!profile) return fail("no_profile", "profile not found", 403);
  if (profile.status === "blocked") return fail("blocked", "access is closed", 403);
  if (!input) return fail("bad_request", "malformed body");

  return sseResponse(async (send) => {
    const startedAt = Date.now();
    const sendError = (code: string, extra: Record<string, unknown> = {}) => send("error", { code, ...extra });

    if (input.event && !input.audio) {
      await handleEvent(input.event, send, deps, userId, profile);
      return;
    }

    const voice = input.audio !== null;
    const timings: Record<string, number> = {};
    /** Writes that must finish before `done` but must not hold up the answer (usage, last_seen). */
    const background: Promise<unknown>[] = [];
    let text: string;

    if (voice) {
      const audio = input.audio!;
      if (audio.length > MAX_AUDIO_BYTES) return sendError("too_long");
      const wav = parseWav(audio);
      if (!wav) return sendError("stt_failed", { message: "audio must be a WAV file" });
      if (wav.seconds > MAX_AUDIO_SECONDS) return sendError("too_long");
      if (wav.seconds < MIN_AUDIO_SECONDS) return sendError("empty");
    } else {
      const typed = (input.text ?? "").trim();
      if (typed.length > MAX_TEXT) return sendError("too_long");
      if ([...typed].length < 2) return sendError("empty");
    }

    // Limits in one round trip; the conversation context is read at the same time (free reads, used later).
    const shooting = voice && input.mode === "shoot";
    const kind: LimitKind = shooting ? "shoot" : voice ? "voice" : "text";
    const rationCtx: RationCtx = { store: deps.store, userId, timezone: profile.timezone, tone: profile.tone, now: deps.now() };
    const contentCtx: ContentCtx = {
      store: deps.store, userId, profile, now: deps.now(), writer: deps.writer, tg: deps.tg, background: deps.background,
    };
    const contextP = Promise.all([
      deps.store.recentMessages(userId, HISTORY_LIMIT),
      deps.store.memoryFacts(userId),
      deps.store.daySummaries(userId, addDays(localDay(deps.now(), profile.timezone), -SUMMARY_KEEP_DAYS), SUMMARIES_IN_CONTEXT),
      loadView(rationCtx),
      todayView(contentCtx),
      deps.store.countIdeas(userId),
      deps.store.ideas(userId, IDEAS_IN_STATE),
    ]);
    contextP.catch(() => {}); // awaited below; a failure here must not become an unhandled rejection
    const [settings, spent, used] = await Promise.all([
      deps.store.getSettings(),
      deps.store.monthSpendUsd(),
      shooting
        ? deps.store.shootSecondsToday(userId)
        : voice
        ? deps.store.voiceSecondsToday(userId)
        : deps.store.textMessagesToday(userId, profile.timezone),
    ]);
    const limit = decideLimits(settings, spent, kind, used, deps.now());
    if (!limit.ok) return sendError(limit.code, limit.until ? { until: limit.until } : {});

    // Studio: the script is read while the phrase is being recognized, to find the place the blogger reads.
    const scriptP = shooting && input.scriptId && input.pos !== null
      ? deps.store.getScript(userId, input.scriptId).catch(() => null)
      : Promise.resolve(null);

    if (voice) {
      const audio = input.audio!;
      const wav = parseWav(audio)!;
      let heard: string;
      const sttStart = Date.now();
      try {
        heard = (await deps.stt.transcribe({
          audio,
          language: "ru",
          testTranscript: input.testTranscript,
          signal: AbortSignal.timeout(STT_TIMEOUT_MS),
        })).text;
      } catch (e) {
        if (!(e instanceof SpeechError) && !(e instanceof DOMException)) throw e;
        console.error("voice-turn stt", e instanceof Error ? e.message : e);
        return sendError("stt_failed");
      }
      timings.stt_ms = Date.now() - sttStart;
      // Recognition is paid by the second whatever it heard; the seconds count toward the voice limit,
      // or toward the shoot limit when read in the studio (units.shoot, migration 0018).
      const seconds = Math.round(wav.seconds * 100) / 100;
      const sttUsage = deps.store.addUsage({
        user_id: userId, kind: "stt", units: shooting ? { seconds, shoot: 1 } : { seconds }, cost_usd: sttCostUsd(settings.prices, seconds),
      });

      text = heard.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
      if (input.mode === "shoot") {
        // F-43: during shooting the assistant is silent. Reading first: a phrase of the script moves the
        // studio prompter (only the word index goes back); otherwise the commands are looked for. The words
        // themselves belong to the video being shot, so they are neither sent back nor stored.
        const script = await scriptP;
        const word = script && input.pos !== null
          ? alignPhrase(scriptWords(script).words.map(normalizeWord), text, input.pos)
          : null;
        const command = word === null ? matchCommand(text) : null;
        if (word !== null) send("position", { word });
        if (command) send("command", { name: command });
        if (command === "shot" && input.scriptId) {
          await deps.store.updateScript(userId, input.scriptId, { status: "shot" }).catch(() => null);
        }
        await sttUsage;
        send("done", { message_id: null, timings, voice_seconds_left: await shootSecondsLeft(deps.store, userId) });
        return;
      }
      if (!input.idea) send("transcript", { text });
      if ([...text].length < 2) {
        await sttUsage;
        return sendError("empty"); // F-22: noise never reaches the model
      }
      background.push(sttUsage);
    } else {
      text = (input.text ?? "").trim();
    }

    if (input.idea) {
      // §6: the idea screen. The words go to the bank as said: no model, nothing spoken, not a conversation message.
      background.push(deps.store.patchProfile(userId, { last_seen_at: deps.now().toISOString() }).catch(() => {}));
      // A long phrase is kept up to 300 characters (a spoken idea cannot be counted while it is said).
      const saved = await saveIdea(deps.store, userId, clipIdea(text));
      await Promise.all(background);
      if (!saved.ok) return sendError(saved.code === "full" ? "ideas_full" : "empty");
      send("idea", { id: saved.idea.id, text: saved.idea.text, duplicate: saved.duplicate });
      send("done", { message_id: null, timings, voice_seconds_left: await voiceSecondsLeft(deps.store, userId) });
      return;
    }

    // F-24: one current frame, JPEG only; anything else is dropped (the turn still goes, without the picture).
    const frame = input.frame && input.frame.length <= MAX_FRAME_BYTES && isJpeg(input.frame) ? input.frame : null;
    if (input.frame && !frame) console.warn("voice-turn: frame dropped (not a JPEG or over 150 KB)");

    background.push(deps.store.patchProfile(userId, { last_seen_at: deps.now().toISOString() }).catch(() => {}));

    const [history, facts, summaries, ration, today, ideaCount, recentIdeas] = await contextP;
    contentCtx.frame = frame;
    // §10.3: the blogger's own words name a risk -> neutral logging before the model says anything.
    const risk = detectRisk(text);
    // §5 of the smarter-Efi design: hard words in this turn or in the loaded history of the last 2 hours.
    const crisis = crisisActive(history, text, deps.now());
    if (risk && ration.coaching) {
      await pauseCoaching(rationCtx);
      ration.coaching = false;
      ration.daily_kcal = null;
      ration.remaining = null;
      ration.goal = null;
    }
    const system = [
      { text: systemPrompt(profile.tone), cache: true },
      {
        text: stateBlock({
          profile,
          facts,
          summaries,
          ideas: { count: ideaCount, recent: recentIdeas },
          openScene: isScene(input.scene) ? input.scene : null,
          now: deps.now(),
          cameraOn: frame !== null,
          voice,
          ration: rationLine(ration),
          content: contentLine(today),
          risk: risk ? RISK_LABEL[risk] : null,
          crisis,
        }),
      },
    ];
    // History is text only: frames never go back to the model (SPEC §7.4).
    const messages: LlmMessage[] = history.map((m): LlmMessage =>
      m.role === "user" ? { role: "user", content: m.text } : { role: "assistant", content: [{ type: "text", text: m.text }] }
    );
    messages.push(
      frame
        ? { role: "user", content: [{ type: "image", mediaType: "image/jpeg", data: toBase64(frame) }, { type: "text", text }] }
        : { role: "user", content: text },
    );

    // Spoken answers: each sentence is queued for tts, in order, before its `say` goes out.
    // TODO(spec): only spoken turns are answered with voice; a typed turn (even during a voice session) stays text.
    const voiceKey = profile.voice_key;
    let speak = voice && voiceIdFor(settings, voiceKey) !== null;
    if (voice && !speak) send("toast", { key: "voice_unavailable" });

    const toolState: ToolState = { sceneShown: null, cameraOn: frame !== null, coachingPaused: risk, crisis };
    const toolLog: { name: string; ok: boolean }[] = risk ? [{ name: "safety_pause", ok: true }] : [];
    const usage: TokenUsage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const spoken: string[] = [];
    let spokenChars = 0;
    let seq = 0;
    let firstTokenMs: number | null = null;
    let sayChain: Promise<void> = Promise.resolve();

    const emitSay = (raw: string) => {
      // §10.3: no sentence with shame, starving or a target under the floor is spoken or shown.
      const guarded = guardSentence(raw);
      if (guarded.replaced) console.warn("voice-turn: unsafe sentence replaced");
      const sentence = guarded.text;
      if (guarded.replaced && spoken.includes(sentence)) return;
      spoken.push(sentence);
      const n = seq++;
      sayChain = sayChain.then(async () => {
        let id: string | null = null;
        if (speak) {
          try {
            id = await deps.store.enqueueTts({ user_id: userId, text: sentence, voice_key: voiceKey });
            spokenChars += sentence.length;
          } catch (e) {
            console.error("voice-turn enqueue tts", e instanceof Error ? e.message : e);
            speak = false; // the rest of the answer stays text (F-21)
            send("toast", { key: "voice_unavailable" });
          }
        }
        if (timings.first_say_ms === undefined) timings.first_say_ms = Date.now() - startedAt;
        send("say", { id, seq: n, text: sentence });
      });
    };

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const left = TURN_BUDGET_MS - (Date.now() - startedAt);
        if (left <= 0) throw new LlmError("turn time budget exhausted");
        // Spoken turns may start with a clause (first sound sooner); typed ones split on sentence ends only.
        const splitter = new SentenceSplitter(12, voice && round === 0 ? 20 : Infinity);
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
          const out = await executeTool(use.name, use.input, toolState, {
            ...rationCtx,
            source: frame ? "camera" : "voice",
            content: contentCtx,
            research: deps.research
              ? {
                profile,
                deps: { ...deps.research, store: deps.store, writer: deps.writer, tg: deps.tg, now: deps.now, background: deps.background },
              }
              : undefined,
          });
          toolLog.push({ name: use.name, ok: !out.isError });
          for (const ev of out.events) send(ev.type, ev.data);
          results.push({ type: "tool_result", tool_use_id: use.id, content: out.result, is_error: out.isError });
        }
        messages.push({ role: "user", content: results });
      }
    } catch (e) {
      if (!(e instanceof LlmError) && !(e instanceof DOMException)) throw e;
      console.error("voice-turn llm", e instanceof Error ? e.message : e);
      await sayChain.catch(() => {});
      await Promise.all(background);
      // The tokens of a failed turn were still spent: count them.
      if (usage.input_tokens + usage.output_tokens > 0) {
        await recordLlmUsage(deps.store, userId, "llm_live", deps.model, usage, settings.prices).catch(() => {});
      }
      return sendError("llm_failed");
    }

    if (spoken.length === 0) emitSay("Готово.");
    await sayChain;
    await Promise.all(background);
    const reply = spoken.join(" ").trim();

    await recordLlmUsage(deps.store, userId, "llm_live", deps.model, usage, settings.prices);
    timings.llm_first_ms = firstTokenMs ?? 0;
    // TODO(spec): N-1 lists tts_first_ms in messages.timings; the first sound happens on the client after this
    // row is written, so it is measured by `pnpm smoke:live` (first_say_ms is the server-side part).
    timings.total_ms = Date.now() - startedAt;
    const via = voice ? "voice" : "text";
    await deps.store.insertMessage({ user_id: userId, role: "user", text, via });
    const messageId = await deps.store.insertMessage({
      user_id: userId,
      role: "assistant",
      text: reply,
      via,
      scene: toolState.sceneShown,
      tools: toolLog.length ? toolLog : null,
      timings,
    });
    // The queued speech is not synthesized yet: count it now so the wave shows `limit` in time.
    const left = Math.max(0, (await voiceSecondsLeft(deps.store, userId)) - Math.round(spokenChars / TTS_CHARS_PER_SECOND));
    send("done", { message_id: messageId, timings, voice_seconds_left: left });
  }, corsHeaders());
}

/** Events without a phrase (§9.3): session_start (the warm-up) and job_done (§7.5). No model is called. */
async function handleEvent(ev: TurnEvent, send: Send, deps: VoiceDeps, userId: string, profile: Profile): Promise<void> {
  const left = () => voiceSecondsLeft(deps.store, userId);
  if (ev.event !== "job_done" || !ev.job_id) {
    send("done", { message_id: null, timings: {}, voice_seconds_left: await left() });
    return;
  }
  const job = await deps.store.getJob(ev.job_id, userId);
  if (!job || (job.state !== "done" && job.state !== "failed")) {
    send("error", { code: "not_ready" });
    return;
  }
  // Night topics (pocket Efi §8) are written while the blogger sleeps: no scene, no line, nothing spoken or kept.
  if (job.payload.night === true) {
    send("done", { message_id: null, timings: {}, voice_seconds_left: await left() });
    return;
  }
  const ctx: ContentCtx = { store: deps.store, userId, profile, now: deps.now(), writer: deps.writer, tg: deps.tg, background: deps.background };
  if (job.state === "done") {
    if (job.kind === "topics") send("scene", { scene: "today", data: { today: await todayView(ctx) } });
    else send("scene", { scene: "scripts", data: { scripts: await scriptsView(ctx) } });
  }
  const line = jobDoneLine(job);
  // The line is spoken only while the voice session is on and the voice limit allows it.
  let id: string | null = null;
  let spokenChars = 0;
  if (ev.voice) {
    const [settings, spent, used] = await Promise.all([deps.store.getSettings(), deps.store.monthSpendUsd(), deps.store.voiceSecondsToday(userId)]);
    const ok = decideLimits(settings, spent, "voice", used, deps.now()).ok && voiceIdFor(settings, profile.voice_key) !== null;
    if (ok) {
      id = await deps.store.enqueueTts({ user_id: userId, text: line, voice_key: profile.voice_key }).catch(() => null);
      if (id) spokenChars = line.length;
    }
  }
  send("say", { id, seq: 0, text: line });
  const messageId = await deps.store.insertMessage({
    user_id: userId, role: "assistant", text: line, via: "event", scene: job.kind === "topics" ? "today" : "scripts", tools: null, timings: null,
  });
  send("done", { message_id: messageId, timings: {}, voice_seconds_left: Math.max(0, (await left()) - Math.round(spokenChars / TTS_CHARS_PER_SECOND)) });
}

export type { Send };
