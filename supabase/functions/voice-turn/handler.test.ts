import { createMockWriter } from "../_shared/content.ts";
import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@1";
import { handleVoiceTurn } from "./handler.ts";
import type { VoiceDeps } from "./handler.ts";
import { createMockLlm, LlmError } from "../_shared/claude.ts";
import { createMockStt } from "../_shared/speech.ts";
import type { LlmClient, LlmRequest, LlmResult } from "../_shared/claude.ts";
import { MemoryStore, parseSse, RecordingTg } from "../_shared/testing.ts";
import type { SseEvent } from "../_shared/testing.ts";

const NOW = new Date("2026-11-13T10:00:00Z");

async function setup(over: Partial<VoiceDeps> = {}) {
  const store = new MemoryStore();
  store.now = () => NOW;
  await store.createProfile({
    id: "u1", telegram_id: 1, tg_username: null, first_name: "Айгерим", display_name: "Айгерим",
    is_owner: false, invited_by: null, invite_code: null, locale: "ru",
  });
  const deps: VoiceDeps = {
    store,
    llm: createMockLlm(),
    stt: createMockStt(),
    model: "claude-haiku-5-5",
    authenticate: (req) => Promise.resolve(req.headers.get("authorization") === "Bearer good" ? "u1" : null),
    now: () => NOW,
    writer: createMockWriter(),
    tg: new RecordingTg(),
    background: () => {},
    ...over,
  };
  return { store, deps };
}

function turn(deps: VoiceDeps, text: string | null, extra: Record<string, string> = {}, auth = "Bearer good") {
  const fd = new FormData();
  if (text !== null) fd.set("text", text);
  for (const [k, v] of Object.entries(extra)) fd.set(k, v);
  return handleVoiceTurn(new Request("https://x/voice-turn", { method: "POST", headers: { authorization: auth }, body: fd }), deps);
}

async function events(res: Response): Promise<SseEvent[]> {
  assertEquals(res.headers.get("content-type")?.startsWith("text/event-stream"), true);
  return parseSse(await res.text());
}

const types = (ev: SseEvent[]) => ev.map((e) => e.type);

Deno.test("401 without a valid JWT; no profile and blocked users are 403", async () => {
  const { deps, store } = await setup();
  assertEquals((await turn(deps, "привет", {}, "Bearer bad")).status, 401);
  assertEquals((await handleVoiceTurn(new Request("https://x/", { method: "POST" }), deps)).status, 401);
  store.profiles[0]!.status = "blocked";
  assertEquals((await turn(deps, "привет")).status, 403);
  store.profiles.length = 0;
  assertEquals((await turn(deps, "привет")).status, 403);
});

Deno.test("GET is 405 and OPTIONS is answered", async () => {
  const { deps } = await setup();
  assertEquals((await handleVoiceTurn(new Request("https://x/", { method: "GET" }), deps)).status, 405);
  assertEquals((await handleVoiceTurn(new Request("https://x/", { method: "OPTIONS" }), deps)).status, 200);
});

Deno.test("a plain text turn: say events, then done; both messages stored; usage recorded", async () => {
  const { deps, store } = await setup();
  const ev = await events(await turn(deps, "как дела"));
  assertEquals(types(ev), ["say", "done"]);
  assertEquals(ev[0]!.data.id, null);
  assertEquals(ev[0]!.data.seq, 0);
  assert(String(ev[0]!.data.text).length > 5);
  assertEquals(store.messages.map((m) => m.role), ["user", "assistant"]);
  assertEquals(store.messages[0]!.text, "как дела");
  assertEquals(store.messages[0]!.via, "text");
  assertEquals(store.messages[1]!.scene ?? null, null);
  assertEquals(ev[1]!.data.message_id, store.messages[1]!.id);
  assertEquals(store.usage.length, 1);
  assertEquals(store.usage[0]!.kind, "llm_live");
  assertEquals(store.usage[0]!.units.in, 400);
  // mock usage is 400 in / 30 out on Haiku 5.5 prices
  assertAlmostEquals(store.usage[0]!.cost_usd, (400 * 0.10 + 30 * 0.50) / 1e6, 1e-9);
});

Deno.test("«покажи рацион» opens the (empty) ration scene, once, and says so (SPEC §15 stage 0)", async () => {
  const { deps, store } = await setup();
  const ev = await events(await turn(deps, "покажи рацион"));
  assertEquals(types(ev), ["scene", "say", "say", "done"]); // "Открыла рацион." + "Он пока пустой, заполни профиль."
  assertEquals(ev[0]!.data.scene, "ration");
  // the scene opens with its data (stage 2): an empty profile, nothing eaten
  const view = (ev[0]!.data.data as { ration: { complete: boolean; eaten: number; daily_kcal: number | null } }).ration;
  assertEquals([view.complete, view.eaten, view.daily_kcal], [false, 0, null]);
  assertEquals(String(ev[1]!.data.text).includes("рацион"), true);
  const assistant = store.messages.find((m) => m.role === "assistant")!;
  assertEquals(assistant.scene, "ration");
  assertEquals(assistant.tools, [{ name: "show_scene", ok: true }]);
  assert(assistant.timings && "total_ms" in assistant.timings);
  // two model calls (tool, then answer) are both billed
  assertEquals(store.usage[0]!.units.in, 800);
});

Deno.test("other scenes: сегодня, сценарии, настройки", async () => {
  for (const [text, scene] of [["что у нас на сегодня", "today"], ["покажи сценарии", "scripts"], ["открой настройки", "settings"]]) {
    const { deps } = await setup();
    const ev = await events(await turn(deps, text!));
    assertEquals(ev.find((e) => e.type === "scene")!.data.scene, scene);
  }
});

Deno.test("the system prompt is cached and the state block is not; tools stream eagerly; limits of §12.2", async () => {
  let seen: LlmRequest | null = null;
  const llm: LlmClient = {
    stream(req, onText) {
      seen = req;
      onText("Привет, я на связи.");
      return Promise.resolve({ content: [{ type: "text", text: "Привет, я на связи." }], stopReason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } });
    },
  };
  const { deps, store } = await setup({ llm });
  store.facts.set("u1", [{ id: 1, text: "не ест глютен" }]);
  await events(await turn(deps, "привет всем", { scene: "ration" }));
  const req = seen as unknown as LlmRequest;
  assertEquals(req.model, "claude-haiku-5-5");
  assertEquals(req.maxTokens, 700);
  assertEquals(req.system[0]!.cache, true);
  assertEquals(req.system[1]!.cache ?? false, false);
  assert(req.system[1]!.text.includes("не ест глютен"));
  assert(req.system[1]!.text.includes("Открытая сцена: ration"));
  assert(req.system[1]!.text.includes("Айгерим"));
  assertEquals(req.tools.map((t) => t.name), [
    "show_scene", "tag_object", "get_ration", "log_food", "undo_food", "calc_allowance", "log_weight", "update_nutrition_profile",
    "pause_coaching", "get_today", "list_scripts", "open_script", "request_script", "revise_script", "get_locations",
    "show_locations", "save_location", "start_shoot", "send_to_telegram", "update_profile", "add_competitor", "remove_competitor",
    "get_research", "run_research", "remember", "forget", "save_idea",
  ]);
  assert(req.system[1]!.text.includes("Рацион: профиль не заполнен"));
  assert(req.tools.every((t) => t.eager_input_streaming));
  assertEquals(req.messages.at(-1), { role: "user", content: "привет всем" });
});

Deno.test("history: the last 20 messages go in, older ones do not", async () => {
  let seen: LlmRequest | null = null;
  const llm: LlmClient = {
    stream(req) {
      seen = req;
      return Promise.resolve({ content: [{ type: "text", text: "Хорошо." }], stopReason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } as LlmResult);
    },
  };
  const { deps, store } = await setup({ llm });
  for (let i = 0; i < 30; i++) {
    await store.insertMessage({ user_id: "u1", role: i % 2 === 0 ? "user" : "assistant", text: `m${i}`, via: "text" });
  }
  await events(await turn(deps, "новая реплика"));
  const msgs = (seen as unknown as LlmRequest).messages;
  assertEquals(msgs.length, 21);
  assertEquals(msgs[0], { role: "user", content: "m10" });
});

Deno.test("monthly_cap_usd = 0: the chat answers with the «break» error and the reset date (SPEC §15 stage 0)", async () => {
  const { deps, store } = await setup();
  store.settings.monthly_cap_usd = 0;
  const ev = await events(await turn(deps, "привет"));
  assertEquals(types(ev), ["error"]);
  assertEquals(ev[0]!.data, { code: "cap_reached", until: "2026-12-01" });
  assertEquals(store.messages.length, 0);
  assertEquals(store.usage.length, 0);
});

Deno.test("spending past the cap stops the next turn", async () => {
  const { deps, store } = await setup();
  store.settings.monthly_cap_usd = 0.0002;
  assertEquals(types(await events(await turn(deps, "привет"))), ["say", "done"]); // costs 0.000055
  assertEquals(types(await events(await turn(deps, "привет ещё"))), ["say", "done"]);
  await store.addUsage({ user_id: "u1", kind: "llm_live", units: {}, cost_usd: 0.0002 });
  assertEquals((await events(await turn(deps, "и ещё раз")))[0]!.data.code, "cap_reached");
});

Deno.test("/pause_all (paused) stops paid calls", async () => {
  const { deps, store } = await setup();
  store.settings.paused = true;
  assertEquals((await events(await turn(deps, "привет")))[0]!.data.code, "paused");
});

Deno.test("daily text limit", async () => {
  const { deps, store } = await setup();
  store.settings.daily_text_messages = 1;
  assertEquals(types(await events(await turn(deps, "первое"))), ["say", "done"]);
  assertEquals((await events(await turn(deps, "второе")))[0]!.data.code, "limit_text");
});

Deno.test("empty, one-character and too long text never reach the model", async () => {
  let called = 0;
  const llm: LlmClient = { stream() { called++; return Promise.reject(new LlmError("should not be called")); } };
  const { deps } = await setup({ llm });
  assertEquals((await events(await turn(deps, "   ")))[0]!.data.code, "empty");
  assertEquals((await events(await turn(deps, "а")))[0]!.data.code, "empty");
  assertEquals((await events(await turn(deps, null)))[0]!.data.code, "empty");
  assertEquals((await events(await turn(deps, "я".repeat(501))))[0]!.data.code, "too_long");
  assertEquals(called, 0);
  // exactly 500 characters is still fine
  assertEquals(types(await events(await turn(deps, "я".repeat(500)))).includes("error"), true); // this stub model rejects, but it was asked
  assertEquals(called, 1);
});

Deno.test("audio that is not a WAV is refused before recognition; an event is a no-op done", async () => {
  const { deps } = await setup();
  const fd = new FormData();
  fd.set("audio", new Blob([new Uint8Array(10)], { type: "audio/wav" }), "a.wav");
  const res = await handleVoiceTurn(new Request("https://x/", { method: "POST", headers: { authorization: "Bearer good" }, body: fd }), deps);
  assertEquals((await events(res))[0]!.data.code, "stt_failed");
  const ev = await events(await turn(deps, null, { event: JSON.stringify({ event: "session_start" }) }));
  assertEquals(types(ev), ["done"]);
});

Deno.test("a model failure becomes llm_failed; nothing is stored; spent tokens are still counted", async () => {
  const { deps, store } = await setup();
  const ev = await events(await turn(deps, "сломай всё"));
  assertEquals(types(ev), ["error"]);
  assertEquals(ev[0]!.data.code, "llm_failed");
  assertEquals(store.messages.length, 0);

  // failure on the second round: the first round's tokens were spent
  let n = 0;
  const llm: LlmClient = {
    stream() {
      if (n++ === 0) {
        return Promise.resolve({
          content: [{ type: "tool_use", id: "t1", name: "show_scene", input: { scene: "ration" } }],
          stopReason: "tool_use", usage: { input_tokens: 500, output_tokens: 20 },
        } as LlmResult);
      }
      return Promise.reject(new LlmError("overloaded"));
    },
  };
  const s2 = await setup({ llm });
  const ev2 = await events(await turn(s2.deps, "покажи рацион"));
  assertEquals(ev2.at(-1)!.data.code, "llm_failed");
  assertEquals(s2.store.usage.length, 1);
  assertEquals(s2.store.usage[0]!.units.in, 500);
});

Deno.test("a refusal never runs tools and is spoken as a short text", async () => {
  const llm: LlmClient = {
    stream() {
      return Promise.resolve({
        content: [{ type: "tool_use", id: "t1", name: "show_scene", input: { scene: "ration" } }],
        stopReason: "refusal", usage: { input_tokens: 10, output_tokens: 1 },
      } as LlmResult);
    },
  };
  const { deps } = await setup({ llm });
  const ev = await events(await turn(deps, "что-то странное"));
  assertEquals(types(ev), ["say", "done"]);
  assert(!ev.some((e) => e.type === "scene"));
});

Deno.test("a tool call truncated at max_tokens is not executed", async () => {
  const llm: LlmClient = {
    stream() {
      return Promise.resolve({
        content: [{ type: "tool_use", id: "t1", name: "show_scene", input: { scene: "ra" } }],
        stopReason: "max_tokens", usage: { input_tokens: 10, output_tokens: 700 },
      } as LlmResult);
    },
  };
  const { deps } = await setup({ llm });
  const ev = await events(await turn(deps, "покажи рацион"));
  assertEquals(types(ev), ["error"]);
});

Deno.test("invalid tool input goes back to the model as an error result and opens nothing", async () => {
  let call = 0;
  const llm: LlmClient = {
    stream(req, onText) {
      if (call++ === 0) {
        return Promise.resolve({
          content: [{ type: "tool_use", id: "t1", name: "show_scene", input: { scene: "moon" } }],
          stopReason: "tool_use", usage: { input_tokens: 10, output_tokens: 5 },
        } as LlmResult);
      }
      const last = req.messages.at(-1)!;
      assert(last.role === "user" && typeof last.content !== "string");
      const block = (last.content as { type: string; is_error?: boolean; content: string }[])[0]!;
      assertEquals(block.is_error, true);
      assert(block.content.startsWith("INVALID_INPUT"));
      onText("Такой сцены нет.");
      return Promise.resolve({ content: [{ type: "text", text: "Такой сцены нет." }], stopReason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } } as LlmResult);
    },
  };
  const { deps, store } = await setup({ llm });
  const ev = await events(await turn(deps, "покажи луну"));
  assert(!ev.some((e) => e.type === "scene"));
  assertEquals(store.messages.at(-1)!.tools, [{ name: "show_scene", ok: false }]);
});

Deno.test("at most 4 tool rounds per turn", async () => {
  let calls = 0;
  const llm: LlmClient = {
    stream() {
      calls++;
      return Promise.resolve({
        content: [{ type: "tool_use", id: `t${calls}`, name: "show_scene", input: { scene: "today" } }],
        stopReason: "tool_use", usage: { input_tokens: 1, output_tokens: 1 },
      } as LlmResult);
    },
  };
  const { deps } = await setup({ llm });
  const ev = await events(await turn(deps, "крути цикл"));
  assertEquals(calls, 4);
  assertEquals(ev.filter((e) => e.type === "scene").length, 1); // one scene per turn
  assertEquals(ev.at(-1)!.type, "done");
});

Deno.test("the turn has a 20 s budget", async () => {
  const { deps } = await setup();
  const real = Date.now;
  let t = 1_000_000;
  Date.now = () => { t += 11_000; return t; };
  try {
    const ev = await events(await turn(deps, "покажи рацион"));
    assertEquals(ev.at(-1)!.data.code, "llm_failed");
  } finally {
    Date.now = real;
  }
});

Deno.test("sentences are streamed one `say` per sentence, in order", async () => {
  const llm: LlmClient = {
    stream(_req, onText) {
      onText("Это первое длинное предложение. ");
      onText("А это второе предложение. Третье");
      return Promise.resolve({ content: [{ type: "text", text: "x" }], stopReason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } as LlmResult);
    },
  };
  const { deps, store } = await setup({ llm });
  const ev = await events(await turn(deps, "расскажи что-нибудь"));
  const says = ev.filter((e) => e.type === "say");
  assertEquals(says.map((e) => e.data.seq), [0, 1, 2]);
  assertEquals(says.map((e) => e.data.text), ["Это первое длинное предложение.", "А это второе предложение.", "Третье"]);
  assertEquals(store.messages.at(-1)!.text, "Это первое длинное предложение. А это второе предложение. Третье");
});

Deno.test("JSON bodies work too", async () => {
  const { deps } = await setup();
  const res = await handleVoiceTurn(
    new Request("https://x/", { method: "POST", headers: { authorization: "Bearer good", "content-type": "application/json" }, body: JSON.stringify({ text: "покажи рацион" }) }),
    deps,
  );
  assertEquals((await events(res)).find((e) => e.type === "scene")!.data.scene, "ration");
});
