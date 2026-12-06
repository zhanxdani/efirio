// Stage 3 acceptance through the real voice-turn handler (SPEC §15): today's three topics with scripts, a script
// written in the background and announced, delivery to Telegram, the teleprompter without the model.
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import type { ScriptWriter } from "../_shared/content.ts";
import { createMockLlm } from "../_shared/claude.ts";
import type { LlmClient, LlmRequest } from "../_shared/claude.ts";
import { createMockStt } from "../_shared/speech.ts";
import { TelegramError } from "../_shared/telegram.ts";
import { MemoryStore, parseSse, RecordingTg } from "../_shared/testing.ts";
import type { SseEvent } from "../_shared/testing.ts";
import { encodeWav } from "../_shared/wav.ts";
import { handleVoiceTurn } from "./handler.ts";
import type { VoiceDeps } from "./handler.ts";

const NOW = new Date("2026-11-17T06:00:00Z"); // 12:00 in Bishkek
const DAY = "2026-11-17";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);

async function setup(over: { writer?: ScriptWriter; llm?: LlmClient } = {}) {
  const store = new MemoryStore();
  store.now = () => NOW;
  const p = await store.createProfile({
    id: "u1", telegram_id: 777, tg_username: null, first_name: "Айгерим", display_name: "Айгерим",
    is_owner: false, invited_by: null, invite_code: null, locale: "ru",
  });
  p.niche = "еда";
  const tg = new RecordingTg();
  const background: Promise<unknown>[] = [];
  const requests: LlmRequest[] = [];
  const inner = over.llm ?? createMockLlm();
  const deps: VoiceDeps = {
    store,
    llm: { stream: (req, onText) => (requests.push(req), inner.stream(req, onText)) },
    stt: createMockStt(),
    model: "claude-haiku-5-5",
    authenticate: () => Promise.resolve("u1"),
    now: () => NOW,
    writer: over.writer ?? createMockWriter(),
    tg,
    background: (pr) => void background.push(pr),
  };
  const settle = async () => {
    while (background.length) await background.shift();
  };
  return { store, deps, tg, settle, requests };
}

const text = (deps: VoiceDeps, t: string) =>
  handleVoiceTurn(new Request("https://x/", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: t }) }), deps);

function voice(deps: VoiceDeps, heard: string, fields: Record<string, string> = {}, frame?: Uint8Array) {
  const fd = new FormData();
  fd.set("audio", new Blob([encodeWav(new Float32Array(16000))], { type: "audio/wav" }), "t.wav");
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  if (frame) fd.set("frame", new Blob([frame], { type: "image/jpeg" }), "f.jpg");
  return handleVoiceTurn(new Request("https://x/", { method: "POST", headers: { "x-mock-transcript": encodeURIComponent(heard) }, body: fd }), deps);
}

const events = async (res: Response): Promise<SseEvent[]> => parseSse(await res.text());
const sceneOf = (ev: SseEvent[]) => ev.find((e) => e.type === "scene")?.data as { scene: string; data: Record<string, unknown> } | undefined;

Deno.test("«Что у нас на сегодня?»: topics by niche are written in the background, then three topics with scripts (§15)", async () => {
  const { deps, store, settle } = await setup();
  let ev = await events(await text(deps, "Что у нас на сегодня?"));
  let sc = sceneOf(ev)!;
  assertEquals(sc.scene, "today");
  assertEquals((sc.data.today as { writing: number }).writing, 1); // «пишу…»
  assertEquals(store.jobs.map((j) => j.kind), ["topics"]); // the mock writer is instant: the state may already be done

  await settle();
  assertEquals(store.jobs[0]!.state, "done");
  ev = await events(await text(deps, "Что у нас на сегодня?"));
  sc = sceneOf(ev)!;
  const today = sc.data.today as { topics: { title: string; color: string; script: { title: string; status: string } | null }[]; writing: number };
  assertEquals(today.topics.length, 3);
  assertEquals(today.topics.map((t) => t.color), ["a", "b", "c"]);
  assert(today.topics.every((t) => t.script?.status === "ready"));
  assertEquals(today.writing, 0);
  assertEquals(store.topics.filter((t) => t.day === DAY).length, 3);
  assertEquals(store.jobs.length, 1); // no second job: topics exist
  // Opus usage is recorded as llm_scripts
  assert(store.usage.some((u) => u.kind === "llm_scripts" && u.cost_usd > 0));
});

Deno.test("«Напиши ещё один про утро»: a background script job, then job_done says it is ready and shows scripts (§15)", async () => {
  const { deps, store, settle } = await setup();
  const ev = await events(await voice(deps, "напиши ещё один про утро"));
  assertEquals(ev.find((e) => e.type === "say")!.data.text, "Пишу."); // the phrase before the tool
  assertEquals(sceneOf(ev)!.scene, "scripts");
  const job = store.jobs[0]!;
  assertEquals([job.kind, job.payload.brief], ["script", "про утро"]);

  await settle();
  const done = store.jobs[0]!;
  assertEquals(done.state, "done");
  const scriptId = done.result!.script_id as number;
  assertEquals(store.scripts.find((s) => s.id === scriptId)!.status, "ready");

  const res = await handleVoiceTurn(new Request("https://x/", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ event: { event: "job_done", job_id: job.id, voice: true } }),
  }), deps);
  const ann = await events(res);
  assertEquals(ann.map((e) => e.type), ["scene", "say", "done"]);
  assertStringIncludes(String(ann[1]!.data.text), "готов");
  assert(typeof ann[1]!.data.id === "string"); // spoken: queued for tts
  assertEquals(store.messages.at(-1)!.via, "event");
});

Deno.test("job_done for a night topics job is silent: only done, no scene, no say, no tts, no message", async () => {
  const { deps, store } = await setup();
  const job = await store.createJob("u1", "topics", { day: "2026-11-17", night: true });
  await store.finishJob(job.id, "done", { topic_ids: [] }, null);
  const ev = await events(await handleVoiceTurn(new Request("https://x/", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ event: { event: "job_done", job_id: job.id, voice: true } }),
  }), deps));
  assertEquals(ev.map((e) => e.type), ["done"]);
  assertEquals(store.messages.length, 0);
  assertEquals(store.tts.length, 0);
});

Deno.test("job_done for someone else's or an unfinished job is refused; no model is called for events", async () => {
  const { deps, store, requests } = await setup();
  const j = await store.createJob("u1", "script", { brief: "x" });
  const other = await store.createJob("u2", "script", { brief: "x" });
  for (const id of [j.id, other.id]) {
    const ev = await events(await handleVoiceTurn(new Request("https://x/", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event: { event: "job_done", job_id: id } }),
    }), deps));
    assertEquals(ev[0]!.data.code, "not_ready");
  }
  assertEquals(requests.length, 0);
});

Deno.test("«Отправь в Телеграм»: today's scripts reach the bot as text (§13), ready ones become «sent» (§15)", async () => {
  const { deps, store, tg, settle } = await setup();
  await events(await text(deps, "Что у нас на сегодня?"));
  await settle();
  const ev = await events(await text(deps, "Отправь в телеграм"));
  assertEquals(ev.find((e) => e.type === "toast")!.data.key, "telegram_sent");
  assertEquals(tg.sent.length, 3);
  assert(tg.sent.every((m) => m.chatId === 777 && m.text.includes("Хук:") && m.text.includes("≈ 30 сек")));
  assert(store.scripts.every((s) => s.status === "sent"));
});

Deno.test("a blocked bot (403) sets bot_blocked and nothing more is sent (F-53)", async () => {
  const { deps, store, tg, settle } = await setup();
  await events(await text(deps, "Что у нас на сегодня?"));
  await settle();
  tg.failWith = new TelegramError(403, "Forbidden: bot was blocked by the user");
  await events(await text(deps, "Отправь в телеграм"));
  assertEquals(store.profiles[0]!.bot_blocked, true);
  assertEquals(tg.sent.length, 0);
});

Deno.test("teleprompter by voice: commands only, the model is never called, «снято» marks the script shot (F-43, §15)", async () => {
  const { deps, store, requests, settle } = await setup();
  await events(await text(deps, "Что у нас на сегодня?"));
  await settle();
  const before = requests.length;
  const msgs = store.messages.length;
  const sid = store.scripts[0]!.id;
  const run = async (heard: string) => await events(await voice(deps, heard, { mode: "shoot", script_id: String(sid) }));

  assertEquals((await run("дальше")).map((e) => [e.type, e.data.name]), [["command", "next"], ["done", undefined]]);
  assertEquals((await run("назад"))[0]!.data.name, "back");
  const talk = await run("а сейчас я покажу, что будет дальше с этим тестом");
  assertEquals(talk.map((e) => e.type), ["done"]); // the video's own words: no command, no transcript sent back
  assertEquals((await run("снято"))[0]!.data.name, "shot");
  assertEquals(store.scripts.find((s) => s.id === sid)!.status, "shot");

  assertEquals(requests.length, before); // no model
  assertEquals(store.messages.length, msgs); // nothing stored
  assertEquals(store.tts.length, 0); // nothing spoken
  assertEquals(store.usage.filter((u) => u.kind === "stt").length, 4); // recognition is still paid and counted
});

Deno.test("the studio reads on its own 20 minutes: shoot seconds are marked and do not eat the voice limit", async () => {
  const { deps, store } = await setup();
  const done = (await events(await voice(deps, "моё утро начинается", { mode: "shoot" }))).find((e) => e.type === "done")!;
  const stt = store.usage.filter((u) => u.kind === "stt");
  assertEquals(stt.map((u) => u.units.shoot), [1]);
  assertEquals(await store.voiceSecondsToday("u1"), 0);
  assertEquals(done.data.voice_seconds_left, 1199); // 1200 - one second of reading
});

Deno.test("over the shoot limit the studio stops with limit_shoot, a conversation still goes", async () => {
  const { deps, store } = await setup();
  await store.addUsage({ user_id: "u1", kind: "stt", units: { seconds: 1200, shoot: 1 }, cost_usd: 0 });
  const shoot = await events(await voice(deps, "дальше", { mode: "shoot" }));
  assertEquals(shoot.map((e) => [e.type, e.data.code]), [["error", "limit_shoot"]]);
  const talk = await events(await voice(deps, "привет, как дела"));
  assert(talk.some((e) => e.type === "transcript"));
  assert(!talk.some((e) => e.type === "error"));
});

async function studioScript(store: MemoryStore, beats = [
  { label: "кадр 1", text: "Ставлю чайник и открываю шторы: свет — мой будильник." },
  { label: "кадр 2", text: "Пять минут на растяжку, пока малыш ещё спит." },
  { label: "кадр 3", text: "Кофе и план на день — три пункта, не больше." },
]) {
  const s = await store.insertScript("u1", {
    topic_id: null, day: DAY, title: "Моё утро", hook: "Я встаю в шесть — и вот что я делаю первым делом.", beats,
    cta: "Напиши в комментариях, во сколько встаёшь ты.", duration_sec: 30,
  });
  return s.id;
}

Deno.test("the studio follows the reading: a phrase of the script moves the text, its words are not kept", async () => {
  const { deps, store } = await setup();
  const sid = await studioScript(store);
  const msgs = store.messages.length;
  const res = await voice(deps, "ставлю чайник и открываю шторы", { mode: "shoot", script_id: String(sid), pos: "11" });
  const body = await res.text();
  const ev = parseSse(body);
  assertEquals(ev.map((e) => e.type), ["position", "done"]);
  assertEquals(ev[0]!.data.word, 16);
  assert(!body.includes("чайник"), "the video's words are not sent back");
  assertEquals(store.messages.length, msgs);
});

Deno.test("reading first, then a command: «дальше» inside the script is reading, alone it is a command", async () => {
  const { deps, store } = await setup();
  const sid = await studioScript(store, [
    { label: "кадр 1", text: "А дальше я ставлю чайник." },
    { label: "кадр 2", text: "Пять минут на растяжку." },
    { label: "кадр 3", text: "Кофе и план на день." },
  ]);
  const run = async (heard: string, fields: Record<string, string>) =>
    (await events(await voice(deps, heard, { mode: "shoot", script_id: String(sid), ...fields }))).map((e) => [e.type, e.data.name ?? e.data.word]);
  assertEquals(await run("а дальше я ставлю чайник", { pos: "11" }), [["position", 16], ["done", undefined]]);
  assertEquals(await run("дальше", { pos: "16" }), [["command", "next"], ["done", undefined]]);
  assertEquals(await run("заново", { pos: "16" }), [["command", "again"], ["done", undefined]]);
  // no pos: commands only, as before (this short phrase holds «дальше»)
  assertEquals(await run("а дальше я ставлю чайник", {}), [["command", "next"], ["done", undefined]]);
  const foreign = await studioScript(store); // a script of another blogger
  store.scripts.find((x) => x.id === foreign)!.user_id = "u2";
  assertEquals(await run("а дальше я ставлю чайник", { pos: "11", script_id: String(foreign) }), [["command", "next"], ["done", undefined]]); // no position
});

Deno.test("«начать съёмку» opens the teleprompter with the first script not yet shot", async () => {
  const { deps, store, settle } = await setup();
  await events(await text(deps, "Что у нас на сегодня?"));
  await settle();
  store.scripts[0]!.status = "shot";
  const sc = sceneOf(await events(await text(deps, "Начать съёмку")))!;
  assertEquals(sc.scene, "shoot");
  const s = (sc.data.script as { id: number; beats: unknown[] });
  assertEquals(s.id, store.scripts[1]!.id);
  assertEquals(s.beats.length, 3);
});

Deno.test("daily_script_jobs: over the limit no job is created and the model is told so (F-57)", async () => {
  const { deps, store } = await setup();
  store.settings.daily_script_jobs = 1;
  await events(await voice(deps, "напиши ещё один про утро"));
  const ev = await events(await voice(deps, "напиши ещё один про вечер"));
  assertEquals(store.jobs.length, 1);
  assertEquals(store.messages.at(-1)!.tools, [{ name: "request_script", ok: false }]);
  assert(ev.some((e) => e.type === "done"));
});

Deno.test("a cap of 0 stops writing too: no job, no Opus call", async () => {
  let calls = 0;
  const writer = createMockWriter();
  const counting: ScriptWriter = { ...writer, script: (p, b) => (calls++, writer.script(p, b)) };
  const { deps, store } = await setup({ writer: counting });
  store.settings.monthly_cap_usd = 0;
  // the conversation itself is stopped by the cap: nothing reaches the tools
  assertEquals((await events(await voice(deps, "напиши ещё один про утро")))[0]!.data.code, "cap_reached");
  assertEquals([store.jobs.length, calls], [0, 0]);
});

Deno.test("a failing writer leaves the job failed and the announcement says so", async () => {
  const { deps, store, settle } = await setup({ writer: createMockWriter({ failOn: /утро/ }) });
  await events(await voice(deps, "напиши ещё один про утро"));
  await settle();
  assertEquals(store.jobs[0]!.state, "failed");
  assertEquals(store.scripts.length, 0);
  const ann = await events(await handleVoiceTurn(new Request("https://x/", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event: { event: "job_done", job_id: store.jobs[0]!.id } }),
  }), deps));
  assertEquals(ann.map((e) => e.type), ["say", "done"]);
  assert(String(ann[0]!.data.text).startsWith("Не получилось"));
});

Deno.test("«запомни это место» keeps the frame in the private bucket only with the camera on (F-40)", async () => {
  const { deps, store } = await setup();
  await events(await voice(deps, "запомни это место — кухня у окна"));
  assertEquals(store.locations.length, 0); // no frame
  const ev = await events(await voice(deps, "запомни это место — кухня у окна", {}, JPEG));
  assertEquals(ev.find((e) => e.type === "toast")!.data.key, "location_saved");
  assertEquals(store.locations[0]!.name, "кухня у окна");
  assertEquals(store.locations[0]!.photo_path, `u1/${store.locations[0]!.id}.jpg`);
  assertEquals(store.photos.get(store.locations[0]!.photo_path!), JPEG);
});

Deno.test("the state block tells the model about today's topics and scripts (§7.4)", async () => {
  const { deps, requests, settle } = await setup();
  await events(await text(deps, "Что у нас на сегодня?"));
  await settle();
  await events(await text(deps, "привет"));
  assertStringIncludes(requests.at(-1)!.system[1]!.text, "Темы на сегодня: 3. Сценариев сегодня: 3, снято 0.");
});
