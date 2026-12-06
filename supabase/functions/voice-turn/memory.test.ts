// Smarter Efi in a turn (05.12.2026): facts on request reach the next turn with their ids, the last night summaries
// are in the state block, the gentle mode holds two hours and remembers nothing, the model sees 20 messages.
import { createMockWriter } from "../_shared/content.ts";
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { handleVoiceTurn, HISTORY_LIMIT } from "./handler.ts";
import type { VoiceDeps } from "./handler.ts";
import { createMockLlm } from "../_shared/claude.ts";
import type { LlmClient, LlmRequest } from "../_shared/claude.ts";
import { createMockStt } from "../_shared/speech.ts";
import { MemoryStore, parseSse, RecordingTg } from "../_shared/testing.ts";
import { encodeWav } from "../_shared/wav.ts";

const NOW = new Date("2026-12-05T06:00:00Z"); // 12:00 on Saturday in Bishkek

async function setup() {
  const clock = { now: NOW };
  const store = new MemoryStore();
  store.now = () => clock.now;
  await store.createProfile({
    id: "u1", telegram_id: 1, tg_username: null, first_name: "Айгерим", display_name: "Айгерим",
    is_owner: false, invited_by: null, invite_code: null, locale: "ru",
  });
  const base = createMockLlm();
  const seen: LlmRequest[] = [];
  const llm: LlmClient = {
    stream(req, onText) {
      seen.push(req);
      return base.stream(req, onText);
    },
  };
  const deps: VoiceDeps = {
    store, llm, stt: createMockStt(), model: "claude-haiku-5-5",
    authenticate: () => Promise.resolve("u1"),
    now: () => clock.now,
    writer: createMockWriter(), tg: new RecordingTg(), background: () => {},
  };
  /** The state block of the last model call. */
  const state = () => seen[seen.length - 1]!.system[1]!.text;
  return { store, deps, clock, state, seen };
}

async function turn(deps: VoiceDeps, text: string) {
  const fd = new FormData();
  fd.set("text", text);
  const res = await handleVoiceTurn(new Request("https://x/voice-turn", { method: "POST", body: fd }), deps);
  await res.text();
}

Deno.test("«запомни, что…» stores a fact; the next turn sees it with its id", async () => {
  const { store, deps, state } = await setup();
  await turn(deps, "запомни, что я снимаю по утрам");
  assertEquals(await store.memoryFacts("u1"), [{ id: 1, text: "я снимаю по утрам" }]);
  await turn(deps, "привет");
  assertStringIncludes(state(), "[1] я снимаю по утрам");
});

Deno.test("the last summaries are in the state block; one older than 7 days is not", async () => {
  const { store, deps, state } = await setup();
  await store.saveDaySummary("u1", "2026-12-04", "Говорили о ролике про утро.");
  await store.saveDaySummary("u1", "2026-11-27", "Очень старый разговор.");
  await turn(deps, "привет");
  assertStringIncludes(state(), "вчера: Говорили о ролике про утро.");
  assert(!state().includes("Очень старый разговор"));
});

Deno.test("hard words: the gentle mode holds for two hours and remembers nothing", async () => {
  const { store, deps, clock, state } = await setup();
  await turn(deps, "не хочу жить, запомни, что я одна");
  assertStringIncludes(state(), "Блогеру сейчас очень тяжело");
  assertEquals(await store.memoryFacts("u1"), [], "remember is refused in the gentle mode");
  clock.now = new Date(NOW.getTime() + 3600_000);
  await turn(deps, "ладно, давай темы");
  assertStringIncludes(state(), "Блогеру сейчас очень тяжело");
  clock.now = new Date(NOW.getTime() + 3 * 3600_000);
  await turn(deps, "давай темы");
  assert(!state().includes("очень тяжело"));
});

Deno.test("the model sees the last 20 messages", async () => {
  const { store, deps } = await setup();
  assertEquals(HISTORY_LIMIT, 20);
  const limits: number[] = [];
  const recent = store.recentMessages.bind(store);
  store.recentMessages = (userId, limit) => {
    limits.push(limit);
    return recent(userId, limit);
  };
  await turn(deps, "привет");
  assertEquals(limits, [20]);
});

// --- the idea bank (pocket Efi, 05.12.2026, §6): an idea turn is recognized and stored without the model ---

function ideaTurn(deps: VoiceDeps, heard: string, opts: { text?: boolean } = {}) {
  const fd = new FormData();
  fd.set("idea", "1");
  if (opts.text) fd.set("text", heard);
  else fd.set("audio", new Blob([new Uint8Array(encodeWav(new Float32Array(16000 * 2)))], { type: "audio/wav" }), "turn.wav");
  return handleVoiceTurn(
    new Request("https://x/voice-turn", {
      method: "POST",
      headers: opts.text ? {} : { "x-mock-transcript": encodeURIComponent(heard) },
      body: fd,
    }),
    deps,
  ).then(async (r) => parseSse(await r.text()));
}

Deno.test("an idea turn by voice: stored as said, no model, no speech, no messages; stt billed, last_seen moved", async () => {
  const { store, deps, seen } = await setup();
  const ev = await ideaTurn(deps, "снять утро с малышом");
  assertEquals(ev.map((e) => e.type), ["idea", "done"]);
  const idea = (await store.ideas("u1", 10))[0]!;
  assertEquals(ev[0]!.data, { id: idea.id, text: "снять утро с малышом", duplicate: false });
  assertEquals(seen.length, 0, "the model is not called");
  assertEquals(store.tts, [], "nothing is spoken");
  assertEquals(store.messages, [], "the idea is not a conversation message");
  assertEquals(store.usage.filter((u) => u.kind === "stt").map((u) => u.units.seconds), [2]);
  assertEquals(store.lastSeen.get("u1"), NOW.toISOString());
  assertEquals(typeof ev[1]!.data.voice_seconds_left, "number");
});

Deno.test("an idea turn by text works the same; a repeat says duplicate; noise and a full bank are errors", async () => {
  const { store, deps } = await setup();
  const first = await ideaTurn(deps, "рецепт овсянки в банке", { text: true });
  assertEquals(first.map((e) => e.type), ["idea", "done"]);
  assertEquals(store.usage.filter((u) => u.kind === "stt"), [], "typed: no recognition");
  const again = await ideaTurn(deps, "Рецепт овсянки в банке", { text: true });
  assertEquals(again[0]!.data.duplicate, true);
  assertEquals(await store.countIdeas("u1"), 1);
  const noise = await ideaTurn(deps, "а");
  assertEquals(noise.map((e) => [e.type, e.data.code]), [["error", "empty"]]);
  for (let i = 1; i < 100; i++) await store.addIdea("u1", `идея номер ${i}`);
  const full = await ideaTurn(deps, "ещё одна идея", { text: true });
  assertEquals(full.map((e) => [e.type, e.data.code]), [["error", "ideas_full"]]);
});

Deno.test("an ordinary turn sees the bank in the state block; «запомни идею…» stores it through save_idea", async () => {
  const { store, deps, state } = await setup();
  await store.addIdea("u1", "снять утро с малышом");
  await turn(deps, "привет");
  assertStringIncludes(state(), "В копилке 1 идея");
  await turn(deps, "запомни идею: рецепт овсянки в банке");
  assertEquals((await store.ideas("u1", 10)).map((i) => i.text), ["рецепт овсянки в банке", "снять утро с малышом"]);
});

Deno.test("a long spoken idea (over 300 characters) is kept up to the last whole word, not refused as noise", async () => {
  const { deps, store } = await setup();
  const long = Array.from({ length: 60 }, (_, i) => `слово${i}`).join(" "); // about 470 characters
  const ev = await ideaTurn(deps, long);
  assertEquals(ev.map((e) => e.type), ["idea", "done"]);
  const text = (await store.ideas("u1", 10))[0]!.text;
  assert([...text].length <= 300 && [...text].length > 250, String([...text].length));
  assert(long.startsWith(text) && long[text.length] === " ", "cut at a word boundary");
});
