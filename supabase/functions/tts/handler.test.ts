// tts (SPEC §9.4): speaks only queued rows of this user, once; expired rows, pause, cap, missing voice.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { handleTts } from "./handler.ts";
import type { TtsDeps } from "./handler.ts";
import { createMockTts, SpeechError } from "../_shared/speech.ts";
import type { TtsProvider } from "../_shared/speech.ts";
import { MemoryStore } from "../_shared/testing.ts";

const NOW = new Date("2026-11-16T10:00:00Z");

async function setup(tts: TtsProvider = createMockTts()) {
  const store = new MemoryStore();
  store.now = () => NOW;
  for (const [id, tg] of [["u1", 1], ["u2", 2]] as const) {
    await store.createProfile({
      id, telegram_id: tg, tg_username: null, first_name: null, display_name: null,
      is_owner: false, invited_by: null, invite_code: null, locale: "ru",
    });
  }
  const calls: { text: string; voiceId: string }[] = [];
  const deps: TtsDeps = {
    store,
    tts: { stream: (r) => (calls.push({ text: r.text, voiceId: r.voiceId }), tts.stream(r)) },
    authenticate: (req) => {
      const a = req.headers.get("authorization");
      return Promise.resolve(a === "Bearer u1" ? "u1" : a === "Bearer u2" ? "u2" : null);
    },
    now: () => NOW,
  };
  return { store, deps, calls };
}

const call = (deps: TtsDeps, id: unknown, who = "u1") =>
  handleTts(new Request("https://x/tts", {
    method: "POST",
    headers: { authorization: `Bearer ${who}`, "content-type": "application/json" },
    body: JSON.stringify({ id }),
  }), deps);

Deno.test("a queued sentence comes back as audio/mpeg once; chars are billed", async () => {
  const { deps, store, calls } = await setup();
  const id = await store.enqueueTts({ user_id: "u1", text: "Открыла рацион.", voice_key: "v2" });
  const res = await call(deps, id);
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("content-type"), "audio/mpeg");
  const body = new Uint8Array(await res.arrayBuffer());
  assertEquals([body[0], body[1]], [0xff, 0xfb]); // an mp3 frame
  assertEquals(calls, [{ text: "Открыла рацион.", voiceId: "mock-voice-2" }]);
  assertEquals(store.usage.map((u) => [u.kind, u.units.chars]), [["tts", 15]]);
  assertEquals(store.usage[0]!.cost_usd, Math.round(15 / 1000 * 0.04 * 1e6) / 1e6);
  assertEquals((await call(deps, id)).status, 404); // taken once
});

Deno.test("someone else's id is not found and stays in the queue; garbage ids are refused", async () => {
  const { deps, store, calls } = await setup();
  const id = await store.enqueueTts({ user_id: "u1", text: "Чужое", voice_key: "v1" });
  assertEquals((await call(deps, id, "u2")).status, 404);
  assertEquals(store.tts.length, 1);
  assertEquals((await call(deps, "drop table")).status, 400);
  assertEquals((await call(deps, 12)).status, 400);
  assertEquals((await call(deps, id, "nobody")).status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("older than 2 minutes: expired, removed, not synthesized", async () => {
  const { deps, store, calls } = await setup();
  const id = await store.enqueueTts({ user_id: "u1", text: "Поздно", voice_key: "v1" });
  store.tts[0]!.expires_at = new Date(NOW.getTime() - 1).toISOString();
  const res = await call(deps, id);
  assertEquals(res.status, 410);
  assertEquals((await res.json()).error.code, "expired");
  assertEquals(store.tts.length, 0);
  assertEquals(calls.length, 0);
});

Deno.test("pause and the monthly cap stop synthesis", async () => {
  const { deps, store, calls } = await setup();
  store.settings.paused = true;
  let res = await call(deps, await store.enqueueTts({ user_id: "u1", text: "Раз", voice_key: "v1" }));
  assertEquals([res.status, (await res.json()).error.code], [429, "paused"]);
  store.settings.paused = false;
  store.settings.monthly_cap_usd = 0;
  res = await call(deps, await store.enqueueTts({ user_id: "u1", text: "Два", voice_key: "v1" }));
  assertEquals([res.status, (await res.json()).error.code], [429, "cap_reached"]);
  assertEquals(calls.length, 0);
});

Deno.test("an exhausted voice limit still lets an already allowed answer finish", async () => {
  const { deps, store } = await setup();
  store.settings.daily_voice_seconds = 1;
  await store.addUsage({ user_id: "u1", kind: "stt", units: { seconds: 10 }, cost_usd: 0 });
  assertEquals((await call(deps, await store.enqueueTts({ user_id: "u1", text: "Договорю", voice_key: "v1" }))).status, 200);
});

Deno.test("no voice configured: 503 no_voice; a vendor failure: 502 tts_failed, nothing billed", async () => {
  let s = await setup();
  s.store.settings.voices = { v1: { label: "1", voice_id: null } };
  let res = await call(s.deps, await s.store.enqueueTts({ user_id: "u1", text: "Тишина", voice_key: "v1" }));
  assertEquals([res.status, (await res.json()).error.code], [503, "no_voice"]);

  s = await setup({ stream: () => Promise.reject(new SpeechError("vendor down")) });
  res = await call(s.deps, await s.store.enqueueTts({ user_id: "u1", text: "Сбой", voice_key: "v1" }));
  assertEquals([res.status, (await res.json()).error.code], [502, "tts_failed"]);
  assertEquals(s.store.usage.length, 0);
});

Deno.test("OPTIONS is answered, GET is 405", async () => {
  const { deps } = await setup();
  assertEquals((await handleTts(new Request("https://x/", { method: "OPTIONS" }), deps)).status, 200);
  assertEquals((await handleTts(new Request("https://x/", { method: "GET" }), deps)).status, 405);
  assert(true);
});

Deno.test("warm-up: {warm: true} boots the function, needs no JWT and speaks nothing", async () => {
  const { deps, store, calls } = await setup();
  const res = await handleTts(new Request("https://x/tts", { method: "POST", body: JSON.stringify({ warm: true }) }), deps);
  assertEquals(res.status, 204);
  assertEquals([calls.length, store.usage.length], [0, 0]);
});
