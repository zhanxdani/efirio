// Smarter Efi in a turn (05.12.2026): facts on request reach the next turn with their ids, the last night summaries
// are in the state block, the gentle mode holds two hours and remembers nothing, the model sees 20 messages.
import { createMockWriter } from "../_shared/content.ts";
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { handleVoiceTurn, HISTORY_LIMIT } from "./handler.ts";
import type { VoiceDeps } from "./handler.ts";
import { createMockLlm } from "../_shared/claude.ts";
import type { LlmClient, LlmRequest } from "../_shared/claude.ts";
import { createMockStt } from "../_shared/speech.ts";
import { MemoryStore, RecordingTg } from "../_shared/testing.ts";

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
  return { store, deps, clock, state };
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
