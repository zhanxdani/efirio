// voice-turn with sound and camera (SPEC §15 stage 1): recognition, tts queue, frame, tag_object, voice limit.
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import { handleVoiceTurn } from "./handler.ts";
import type { VoiceDeps } from "./handler.ts";
import { createMockLlm } from "../_shared/claude.ts";
import type { LlmClient, LlmRequest } from "../_shared/claude.ts";
import { createMockStt } from "../_shared/speech.ts";
import type { SttProvider } from "../_shared/speech.ts";
import { MemoryStore, parseSse, RecordingTg } from "../_shared/testing.ts";
import type { SseEvent } from "../_shared/testing.ts";
import { encodeWav } from "../_shared/wav.ts";

const NOW = new Date("2026-11-16T10:00:00Z");
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);

function spyLlm(inner: LlmClient = createMockLlm()): LlmClient & { requests: LlmRequest[] } {
  const requests: LlmRequest[] = [];
  return {
    requests,
    stream(req, onText) {
      requests.push(structuredClone({ ...req, signal: undefined }));
      return inner.stream(req, onText);
    },
  };
}

function spyStt(inner: SttProvider = createMockStt()): SttProvider & { calls: number } {
  const s = {
    calls: 0,
    transcribe(r: Parameters<SttProvider["transcribe"]>[0]) {
      s.calls++;
      return inner.transcribe(r);
    },
  };
  return s;
}

async function setup(over: Partial<VoiceDeps> = {}) {
  const store = new MemoryStore();
  store.now = () => NOW;
  await store.createProfile({
    id: "u1", telegram_id: 1, tg_username: null, first_name: "Айгерим", display_name: "Айгерим",
    is_owner: false, invited_by: null, invite_code: null, locale: "ru",
  });
  const llm = spyLlm();
  const stt = spyStt();
  const deps: VoiceDeps = {
    store,
    llm,
    stt,
    model: "claude-haiku-5-5",
    authenticate: (req) => Promise.resolve(req.headers.get("authorization") === "Bearer good" ? "u1" : null),
    now: () => NOW,
    writer: createMockWriter(),
    tg: new RecordingTg(),
    background: () => {},
    ...over,
  };
  return { store, deps, llm, stt };
}

const wav = (seconds: number) => encodeWav(new Float32Array(Math.round(16000 * seconds)));

function voiceTurn(deps: VoiceDeps, heard: string, opts: { seconds?: number; frame?: Uint8Array; audio?: Uint8Array } = {}) {
  const fd = new FormData();
  fd.set("audio", new Blob([opts.audio ?? wav(opts.seconds ?? 1.5)], { type: "audio/wav" }), "turn.wav");
  if (opts.frame) fd.set("frame", new Blob([opts.frame], { type: "image/jpeg" }), "frame.jpg");
  return handleVoiceTurn(
    new Request("https://x/voice-turn", {
      method: "POST",
      headers: { authorization: "Bearer good", "x-mock-transcript": encodeURIComponent(heard) },
      body: fd,
    }),
    deps,
  );
}

const events = async (res: Response): Promise<SseEvent[]> => parseSse(await res.text());
const types = (ev: SseEvent[]) => ev.map((e) => e.type);

Deno.test("a spoken phrase: transcript first, then scene, sentences queued for tts in order, done", async () => {
  const { deps, store } = await setup();
  const ev = await events(await voiceTurn(deps, "покажи рацион", { seconds: 2 }));
  assertEquals(types(ev), ["transcript", "scene", "say", "say", "done"]);
  assertEquals(ev[0]!.data.text, "покажи рацион");
  const says = ev.filter((e) => e.type === "say");
  assertEquals(says.map((s) => s.data.seq), [0, 1]);
  // every sentence has a queue id; the queue holds exactly those sentences, in this user's voice
  assertEquals(store.tts.map((r) => r.id), says.map((s) => s.data.id));
  assertEquals(store.tts.map((r) => r.text), says.map((s) => s.data.text));
  assert(store.tts.every((r) => r.user_id === "u1" && r.voice_key === "v1"));
  // recognition is billed by the WAV duration (from the header, not from the client)
  const stt = store.usage.find((u) => u.kind === "stt")!;
  assertEquals(stt.units.seconds, 2);
  assertEquals(stt.cost_usd, Math.round((2 / 60) * 0.0034 * 1e6) / 1e6);
  // the transcript is what is stored, via voice; timings include recognition
  assertEquals(store.messages.map((m) => [m.role, m.via]), [["user", "voice"], ["assistant", "voice"]]);
  assertEquals(store.messages[0]!.text, "покажи рацион");
  assert(typeof store.messages[1]!.timings?.stt_ms === "number");
  assert(typeof store.messages[1]!.timings?.first_say_ms === "number");
});

Deno.test("«что у меня в руках» with the camera on: the frame goes to the model, tag_object puts a label (SPEC §15)", async () => {
  const { deps, llm, store } = await setup();
  const ev = await events(await voiceTurn(deps, "что у меня в руках", { frame: JPEG }));
  assertEquals(types(ev), ["transcript", "tag", "say", "done"]);
  assertEquals(ev[1]!.data.label, "пачка чипсов");
  // the current turn carries the picture, then the text; the state block says the camera is on
  const first = llm.requests[0]!;
  const cur = first.messages[first.messages.length - 1]!;
  assert(cur.role === "user" && Array.isArray(cur.content));
  assertEquals(cur.content.map((b) => b.type), ["image", "text"]);
  assertStringIncludes(first.system[1]!.text, "Камера включена");
  // frames never reach the stored history
  assertEquals(store.messages[0]!.text, "что у меня в руках");
  assertEquals(store.messages[1]!.tools, [{ name: "tag_object", ok: true }]);

  // the next turn sends history as text only
  await events(await voiceTurn(deps, "покажи рацион"));
  const next = llm.requests[llm.requests.length - 1]!;
  const imagesInHistory = next.messages.slice(0, -1).filter((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "image"));
  assertEquals(imagesInHistory.length, 0);
});

Deno.test("without a frame tag_object is refused and no label appears; a non-JPEG frame is dropped", async () => {
  const { deps, store, llm } = await setup();
  let ev = await events(await voiceTurn(deps, "что у меня в руках"));
  assertEquals(ev.some((e) => e.type === "tag"), false);
  assertEquals(store.messages[1]!.tools, [{ name: "tag_object", ok: false }]);
  assertStringIncludes(llm.requests[0]!.system[1]!.text, "Камера выключена");

  ev = await events(await voiceTurn(deps, "что у меня в руках", { frame: new TextEncoder().encode("<svg>") }));
  assertEquals(ev.some((e) => e.type === "tag"), false);
  const big = new Uint8Array(150_001);
  big.set(JPEG.subarray(0, 3));
  ev = await events(await voiceTurn(deps, "что у меня в руках", { frame: big }));
  assertEquals(ev.some((e) => e.type === "tag"), false);
});

Deno.test("voice limit: no recognition, no model once daily_voice_seconds is used up (F-57)", async () => {
  const { deps, store, stt, llm } = await setup();
  store.settings.daily_voice_seconds = 60;
  await store.addUsage({ user_id: "u1", kind: "stt", units: { seconds: 45 }, cost_usd: 0 });
  await store.addUsage({ user_id: "u1", kind: "tts", units: { chars: 225 }, cost_usd: 0 }); // 15 s
  const ev = await events(await voiceTurn(deps, "покажи рацион"));
  assertEquals(types(ev), ["error"]);
  assertEquals(ev[0]!.data.code, "limit_voice");
  assertEquals(stt.calls, 0);
  assertEquals(llm.requests.length, 0);
  // typing still works: the text limit is separate
  const t = await handleVoiceTurn(new Request("https://x/", {
    method: "POST", headers: { authorization: "Bearer good", "content-type": "application/json" },
    body: JSON.stringify({ text: "покажи рацион" }),
  }), deps);
  assertEquals((await events(t)).some((e) => e.type === "scene"), true);
});

Deno.test("voice_seconds_left in done counts the queued speech", async () => {
  const { deps, store } = await setup();
  store.settings.daily_voice_seconds = 100;
  const ev = await events(await voiceTurn(deps, "покажи рацион", { seconds: 4 }));
  const queued = store.tts.reduce((n, r) => n + r.text.length, 0);
  assertEquals(ev[ev.length - 1]!.data.voice_seconds_left, 100 - 4 - Math.round(queued / 15));
});

Deno.test("spoken turns do not use up the daily text-message limit", async () => {
  const { deps, store } = await setup();
  store.settings.daily_text_messages = 1;
  for (let i = 0; i < 3; i++) assertEquals(types(await events(await voiceTurn(deps, "покажи рацион"))).at(-1), "done");
  const t = await handleVoiceTurn(new Request("https://x/", {
    method: "POST", headers: { authorization: "Bearer good", "content-type": "application/json" },
    body: JSON.stringify({ text: "покажи рацион" }),
  }), deps);
  assertEquals(types(await events(t)).at(-1), "done");
});

Deno.test("recognition failure: stt_failed, nothing billed, nothing stored, no model call (F-21)", async () => {
  const { deps, store, llm } = await setup();
  const ev = await events(await voiceTurn(deps, "__fail__"));
  assertEquals(types(ev), ["error"]);
  assertEquals(ev[0]!.data.code, "stt_failed");
  assertEquals(store.usage.length, 0);
  assertEquals(store.messages.length, 0);
  assertEquals(llm.requests.length, 0);
});

Deno.test("noise: a transcript under 2 characters is billed but never reaches the model (F-22)", async () => {
  const { deps, store, llm } = await setup();
  for (const heard of ["", "а", "  "]) {
    const ev = await events(await voiceTurn(deps, heard));
    assertEquals(types(ev), ["transcript", "error"]);
    assertEquals(ev[1]!.data.code, "empty");
  }
  assertEquals(llm.requests.length, 0);
  assertEquals(store.usage.filter((u) => u.kind === "stt").length, 3);
  assertEquals(store.messages.length, 0);
});

Deno.test("audio bounds: over 30 s is too_long, under 0.2 s is empty, neither is recognized", async () => {
  const { deps, stt } = await setup();
  assertEquals((await events(await voiceTurn(deps, "привет", { seconds: 30.5 })))[0]!.data.code, "too_long");
  assertEquals((await events(await voiceTurn(deps, "привет", { seconds: 0.1 })))[0]!.data.code, "empty");
  assertEquals(stt.calls, 0);
});

Deno.test("no voice picked yet: the answer stays text (say id null) with a toast (F-21, SPEC §17.2)", async () => {
  const { deps, store } = await setup();
  store.settings.voices = { v1: { label: "1", voice_id: null } };
  const ev = await events(await voiceTurn(deps, "покажи рацион"));
  assertEquals(ev.find((e) => e.type === "toast")!.data.key, "voice_unavailable");
  assert(ev.filter((e) => e.type === "say").every((e) => e.data.id === null));
  assertEquals(store.tts.length, 0);
});

Deno.test("typed turns are not spoken: say id stays null and nothing is queued", async () => {
  const { deps, store } = await setup();
  const t = await handleVoiceTurn(new Request("https://x/", {
    method: "POST", headers: { authorization: "Bearer good", "content-type": "application/json" },
    body: JSON.stringify({ text: "покажи рацион" }),
  }), deps);
  assert((await events(t)).filter((e) => e.type === "say").every((e) => e.data.id === null));
  assertEquals(store.tts.length, 0);
});

Deno.test("a cap of 0 stops voice before recognition", async () => {
  const { deps, store, stt } = await setup();
  store.settings.monthly_cap_usd = 0;
  const ev = await events(await voiceTurn(deps, "покажи рацион"));
  assertEquals(ev[0]!.data.code, "cap_reached");
  assertEquals(stt.calls, 0);
});
