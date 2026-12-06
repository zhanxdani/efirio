// remember / forget (smarter Efi, 05.12.2026; F-54, F-54a): facts only on the blogger's request, forget for facts
// and night summaries of this blogger only, nothing remembered during the gentle mode.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { MEMORY_TOOL_DEFS, MEMORY_TOOLS, runMemoryTool } from "./memory-tools.ts";
import { MemoryStore } from "./testing.ts";
import type { ToolState } from "./tools.ts";

function setup() {
  const store = new MemoryStore();
  const run = (name: string, input: unknown, state: Partial<ToolState> = {}, userId = "u1") =>
    runMemoryTool(name, input, { sceneShown: null, ...state }, { store, userId });
  return { store, run };
}

Deno.test("memory tools: three strict tools, no client events", () => {
  assertEquals([...MEMORY_TOOLS], ["remember", "forget", "save_idea"]);
  for (const t of MEMORY_TOOL_DEFS) assertEquals(t.input_schema.additionalProperties, false);
});

Deno.test("remember: the text is tidied, checked and stored once", async () => {
  const { store, run } = setup();
  const first = await run("remember", { text: "  «не ест глютен»\n" });
  assertEquals(first, { result: "Запомнила: «не ест глютен».", isError: false, events: [] });
  assertEquals((await store.memoryFacts("u1")).map((f) => f.text), ["не ест глютен"]);
  assertEquals((await run("remember", { text: "сын   Алихан,\n8 месяцев" })).result, "Запомнила: «сын Алихан, 8 месяцев».");
  const again = await run("remember", { text: "Не ест глютен" });
  assertEquals(again.result, "Это уже есть в памяти.");
  assertEquals(again.isError, false);
  assert((await run("remember", { text: "я".repeat(201) })).isError, "over 200 characters");
  assert((await run("remember", { text: "«ок»" })).isError, "under 3 characters");
  assert((await run("remember", { text: "x", extra: 1 })).isError, "only the field text");
  assert((await run("remember", { text: 5 })).isError, "text must be a string");
  assertEquals((await store.memoryFacts("u1")).length, 2);
});

Deno.test("remember: a full memory asks the blogger to clean up; the gentle mode remembers nothing", async () => {
  const { store, run } = setup();
  for (let i = 1; i <= 50; i++) await store.addMemoryFact("u1", `факт номер ${i}`);
  const full = await run("remember", { text: "снимает утром" });
  assertEquals(full.result, "Память полна (50 фактов): предложи блогеру удалить лишнее в настройках.");
  assert(full.isError);
  const calm = await run("remember", { text: "снимает утром" }, { crisis: true }, "u2");
  assertEquals(calm.result, "Сейчас не запоминаем.");
  assert(calm.isError);
  assertEquals(await store.memoryFacts("u2"), []);
});

Deno.test("forget: a fact or a day of this blogger only; a missing one is an error", async () => {
  const { store, run } = setup();
  await store.addMemoryFact("u1", "не ест глютен");
  await store.addMemoryFact("u2", "чужой факт");
  await store.saveDaySummary("u1", "2026-12-04", "Говорили о ролике про утро.");
  const [fact] = await store.memoryFacts("u1");
  const [theirs] = await store.memoryFacts("u2");
  const [summary] = await store.daySummaries("u1", "2026-11-01", 7);
  assertEquals(await run("forget", { kind: "fact", id: fact!.id }), { result: "Забыла.", isError: false, events: [] });
  const gone = await run("forget", { kind: "fact", id: fact!.id });
  assertEquals(gone.result, "Такой записи нет.");
  assert(gone.isError);
  assert((await run("forget", { kind: "fact", id: theirs!.id })).isError, "someone else's fact");
  assertEquals((await store.memoryFacts("u2")).length, 1);
  assert((await run("forget", { kind: "day", id: summary!.id + 100 })).isError, "no such day");
  assertEquals((await run("forget", { kind: "day", id: summary!.id })).result, "Забыла.");
  assertEquals(await store.hasDaySummary("u1", "2026-12-04"), false);
  for (const bad of [{ kind: "note", id: 1 }, { kind: "fact", id: 0 }, { kind: "fact", id: 1.5 }, { kind: "fact" }, { kind: "fact", id: 1, x: 1 }]) {
    assert((await run("forget", bad)).isError, JSON.stringify(bad));
  }
});

Deno.test("save_idea: stored as said, once; it works in the gentle mode too (pocket Efi §6)", async () => {
  const { store, run } = setup();
  assertEquals(await run("save_idea", { text: " «снять утро с малышом» " }), { result: "Записала в копилку.", isError: false, events: [] });
  assertEquals((await store.ideas("u1", 10)).map((i) => i.text), ["снять утро с малышом"]);
  const again = await run("save_idea", { text: "Снять утро с малышом" });
  assertEquals(again, { result: "Эта идея уже в копилке.", isError: false, events: [] });
  const calm = await run("save_idea", { text: "рецепт овсянки в банке" }, { crisis: true });
  assertEquals(calm.result, "Записала в копилку.");
  assertEquals(await store.countIdeas("u1"), 2);
  assert((await run("save_idea", { text: "аб" })).isError, "under 3 characters");
  assert((await run("save_idea", { text: "x".repeat(301) })).isError, "over 300 characters");
  const extra = await run("save_idea", { text: "идея", extra: 1 });
  assert(extra.isError);
  assert(extra.result.startsWith("INVALID_INPUT"));
});

Deno.test("save_idea: a full bank asks to delete old ideas", async () => {
  const { store, run } = setup();
  for (let i = 1; i <= 100; i++) await store.addIdea("u1", `идея номер ${i}`);
  const full = await run("save_idea", { text: "ещё одна идея" });
  assertEquals(full.result, "В копилке уже 100 идей: предложи блогеру удалить старые в «Сценариях».");
  assert(full.isError);
});

Deno.test("forget: kind idea removes this blogger's idea only", async () => {
  const { store, run } = setup();
  const mine = await store.addIdea("u1", "снять утро с малышом");
  const theirs = await store.addIdea("u2", "чужая идея");
  assertEquals((await run("forget", { kind: "idea", id: mine.idea!.id })).result, "Забыла.");
  assertEquals(await store.countIdeas("u1"), 0);
  const other = await run("forget", { kind: "idea", id: theirs.idea!.id });
  assertEquals(other.result, "Такой записи нет.");
  assert(other.isError);
  assertEquals(await store.countIdeas("u2"), 1);
});
