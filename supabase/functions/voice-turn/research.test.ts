// Stage 4 through the real voice-turn handler: «добавь @…», «запусти разбор», «что залетает у конкурентов».
import { assert, assertEquals } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import { createMockLlm } from "../_shared/claude.ts";
import { createMockAnalyzer, createMockCollector, createMockTranscriber } from "../_shared/research.ts";
import { stepRun } from "../_shared/research-service.ts";
import { createMockStt } from "../_shared/speech.ts";
import { MemoryStore, parseSse, RecordingTg } from "../_shared/testing.ts";
import type { SseEvent } from "../_shared/testing.ts";
import { handleVoiceTurn } from "./handler.ts";
import type { VoiceDeps } from "./handler.ts";

async function setup(withResearch = true) {
  let now = new Date("2026-11-17T06:00:00Z");
  const store = new MemoryStore();
  store.now = () => now;
  const p = await store.createProfile({
    id: "u1", telegram_id: 777, tg_username: null, first_name: "Айгерим", display_name: "Айгерим",
    is_owner: false, invited_by: null, invite_code: null, locale: "ru",
  });
  p.niche = "еда";
  const background: Promise<unknown>[] = [];
  const deps: VoiceDeps = {
    store, llm: createMockLlm(), stt: createMockStt(), model: "claude-haiku-5-5", authenticate: () => Promise.resolve("u1"),
    now: () => now, writer: createMockWriter(), tg: new RecordingTg(), background: (pr) => void background.push(pr),
    research: withResearch
      ? { collector: createMockCollector(() => now), transcriber: createMockTranscriber(), analyzer: createMockAnalyzer(), ownerIds: [] }
      : undefined,
  };
  const settle = async () => {
    while (background.length) await background.shift();
  };
  const tickMinute = async () => {
    now = new Date(now.getTime() + 60_000);
    for (const r of store.runs.filter((x) => !["done", "failed"].includes(x.state))) {
      await stepRun({ ...deps.research!, store, writer: deps.writer, tg: deps.tg, now: deps.now, background: deps.background }, r.id);
    }
    await settle();
  };
  return { store, deps, settle, tickMinute };
}

const say = async (deps: VoiceDeps, t: string): Promise<SseEvent[]> =>
  parseSse(await (await handleVoiceTurn(new Request("https://x/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: t }) }), deps)).text());
const sceneOf = (ev: SseEvent[]) => ev.find((e) => e.type === "scene")?.data as { scene: string; data: { research?: Record<string, unknown> } } | undefined;

Deno.test("«Добавь @Aidana.Vlog»: the account is normalized, added, and the research scene opens (F-44)", async () => {
  const { store, deps } = await setup();
  const ev = await say(deps, "Добавь @Aidana.Vlog");
  assertEquals(store.competitors.map((c) => c.username), ["aidana.vlog"]);
  const sc = sceneOf(ev)!;
  assertEquals(sc.scene, "research");
  assertEquals((sc.data.research!.competitors as unknown[]).length, 1);
  await say(deps, "Добавь @aidana.vlog"); // a duplicate is not added twice
  assertEquals(store.competitors.length, 1);
});

Deno.test("«Запусти разбор» → the first run in the background; «что залетает у конкурентов» shows three topics", async () => {
  const { store, deps, settle, tickMinute } = await setup();
  for (const a of ["aidana.vlog", "baktygul.cook", "dana_kz"]) await say(deps, `Добавь @${a}`);
  let ev = await say(deps, "Запусти разбор");
  assertEquals(sceneOf(ev)!.scene, "research");
  await settle();
  assertEquals(store.runs.length, 1);
  assertEquals(store.runs[0]!.kind, "first");
  for (let i = 0; i < 6 && store.runs[0]!.state !== "done"; i++) await tickMinute();
  assertEquals(store.runs[0]!.state, "done");

  ev = await say(deps, "Что залетает у конкурентов?");
  const r = sceneOf(ev)!.data.research!;
  assertEquals(r.count, 30);
  assertEquals(r.strong, 6);
  assertEquals((r.topics as { title: string; evidence: unknown[] }[]).map((t) => t.title), ["Утро за 30 секунд", "Один шаг вместо десяти", "Результат в начале"]);
  assert((r.topics as { evidence: unknown[] }[]).every((t) => t.evidence.length > 0));

  // the research topics become today's topics (the `today` scene prefers them)
  ev = await say(deps, "Что у нас на сегодня?");
  const today = (sceneOf(ev)!.data as unknown as { today: { topics: { title: string; source?: string }[] } }).today;
  assertEquals(today.topics.map((t) => t.title), ["Утро за 30 секунд", "Один шаг вместо десяти", "Результат в начале"]);
});

Deno.test("without the research services the tools say so and nothing starts", async () => {
  const { store, deps } = await setup(false);
  await say(deps, "Добавь @aidana.vlog");
  await say(deps, "Запусти разбор");
  assertEquals(store.runs.length, 0);
});
