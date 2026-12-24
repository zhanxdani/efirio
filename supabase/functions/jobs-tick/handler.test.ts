import { assert, assertEquals } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import { createMockAnalyzer, createMockCollector, createMockTranscriber, MOCK_ACCOUNTS } from "../_shared/research.ts";
import type { Analyzer } from "../_shared/research.ts";
import { MemoryStore, RecordingTg } from "../_shared/testing.ts";
import { runJob, todayView } from "../_shared/content-service.ts";
import { handleTick, localTime, NIGHT_TOPIC_TRIES, SEEN_DAYS } from "./handler.ts";
import type { TickDeps } from "./handler.ts";

async function setup(nowIso: string, opts: { research?: boolean; analyzer?: Analyzer } = {}) {
  let now = new Date(nowIso);
  const store = new MemoryStore();
  store.now = () => now;
  const p = await store.createProfile({
    id: "u1", telegram_id: 777, tg_username: null, first_name: null, display_name: null,
    is_owner: false, invited_by: null, invite_code: null, locale: "ru",
  });
  p.niche = "еда";
  const tg = new RecordingTg();
  const background: Promise<unknown>[] = [];
  const deps: TickDeps = {
    store, writer: createMockWriter(), tg, cronSecret: "s3cret", appUrl: "https://lefiria.vercel.app",
    now: () => now, background: (pr) => void background.push(pr),
    research: opts.research
      ? { collector: createMockCollector(() => now), transcriber: createMockTranscriber(), analyzer: opts.analyzer ?? createMockAnalyzer(), ownerIds: [1] }
      : undefined,
  };
  if (opts.research) for (const a of MOCK_ACCOUNTS) await store.addCompetitor("u1", a);
  const tick = async () => {
    const res = await handleTick(new Request("https://x/", { method: "POST", headers: { "x-cron-secret": "s3cret" } }), deps);
    while (background.length) await background.shift();
    return res;
  };
  return { store, tg, deps, tick, setNow: (iso: string) => (now = new Date(iso)) };
}

Deno.test("only pg_cron with the secret may tick", async () => {
  const { deps } = await setup("2026-11-17T02:00:00Z");
  assertEquals((await handleTick(new Request("https://x/", { method: "POST" }), deps)).status, 401);
  assertEquals((await handleTick(new Request("https://x/", { method: "POST", headers: { "x-cron-secret": "nope" } }), deps)).status, 401);
  assertEquals((await handleTick(new Request("https://x/", { method: "GET" }), deps)).status, 405);
  assertEquals((await handleTick(new Request("https://x/", { method: "POST", headers: { "x-cron-secret": "" } }), { ...deps, cronSecret: "" })).status, 401);
});

Deno.test("morning digest by niche (F-50): topics first, the digest on the next tick, once a day", async () => {
  // 02:30 UTC = 08:30 in Bishkek: before the 09:00 digest
  const { store, tg, tick, setNow } = await setup("2026-11-17T02:30:00Z");
  await tick();
  assertEquals([store.jobs.length, tg.sent.length], [0, 0]);

  setNow("2026-11-17T03:01:00Z"); // 09:01 local: topics are prepared (a topics job), no digest yet
  let r = await (await tick()).json();
  assertEquals(r.topics_started, 1);
  assertEquals(store.topics.length, 3);
  assertEquals(tg.sent.length, 0);

  setNow("2026-11-17T03:02:00Z"); // next tick: the digest goes out with the three topics and an «Открыть» button
  r = await (await tick()).json();
  assertEquals(r.digests, 1);
  assertEquals(tg.sent.length, 1);
  assert(tg.sent[0]!.text.startsWith("Доброе утро. Три темы на сегодня: "));
  assert(tg.sent[0]!.text.endsWith("Разбора конкурентов сегодня не было."));
  // F-4b: «Открыть» opens the Mini App inside Telegram, «В браузере» is the plain link
  assertEquals(tg.sent[0]!.keyboard?.inline_keyboard[0], [
    { text: "Открыть", web_app: { url: "https://lefiria.vercel.app" } },
    { text: "В браузере", url: "https://lefiria.vercel.app" },
  ]);
  assertEquals(store.profiles[0]!.digest_sent_on, "2026-11-17");

  setNow("2026-11-17T05:00:00Z"); // later that day: nothing more
  await tick();
  assertEquals(tg.sent.length, 1);
  assertEquals(store.jobs.length, 1);
});

Deno.test("no digest for /stop, a blocked bot, or when the script limit stops the topics", async () => {
  let s = await setup("2026-11-17T03:01:00Z");
  s.store.profiles[0]!.notifications = false;
  await s.tick();
  assertEquals([s.store.jobs.length, s.tg.sent.length], [0, 0]);

  s = await setup("2026-11-17T03:01:00Z");
  s.store.settings.daily_script_jobs = 0;
  await s.tick();
  assertEquals(s.store.jobs.length, 0);
  assertEquals(s.store.profiles[0]!.digest_sent_on, "2026-11-17"); // given up for today, no retry every minute
});

Deno.test("the topics job: an unused idea goes into the first topic, three stories of the day, a rerun adds none", async () => {
  const { store, deps } = await setup("2026-11-17T03:01:00Z"); // 09:01 in Bishkek
  const older = (await store.addIdea("u1", "Завтрак для мамы на бегу")).idea!;
  const newest = (await store.addIdea("u1", "Плов за 20 минут")).idea!;
  const job = await store.createJob("u1", "topics", {});
  assert(await runJob(deps, job.id));
  assertEquals((await store.getJob(job.id))!.state, "done");
  // Ideas go newest first, so idea 1 of the prompt is the newest one.
  assertEquals(store.topics.map((t) => t.idea_id ?? null), [newest.id, null, null]);
  assertEquals(store.ideaRows.find((i) => i.id === newest.id)!.used_topic_id, store.topics[0]!.id);
  assertEquals(store.ideaRows.find((i) => i.id === older.id)!.used_topic_id, null);
  const stories = await store.storiesForDay("u1", "2026-11-17");
  assertEquals(stories.map((s) => s.n), [1, 2, 3]);

  const again = await store.createJob("u1", "topics", {});
  assert(await runJob(deps, again.id));
  assertEquals(store.topics.length, 3);
  assertEquals((await store.storiesForDay("u1", "2026-11-17")).length, 3);

  const view = await todayView({ store, userId: "u1", profile: store.profiles[0]!, now: deps.now(), writer: deps.writer, tg: deps.tg, background: () => {} });
  assertEquals(view.stories.map((s) => s.text), stories.map((s) => s.text));
});

// Bishkek is UTC+6: 23:10Z on 16.11 is 05:10 on 17.11.
async function seenSetup(nowIso: string, seenIso = "2026-11-16T10:00:00Z") {
  const s = await setup(nowIso);
  s.store.lastSeen.set("u1", seenIso);
  return s;
}

Deno.test("night topics at 05:00–06:00 local for everyone seen in 3 days, even with notifications off and a blocked bot", async () => {
  const { store, tick } = await seenSetup("2026-11-16T23:10:00Z");
  store.profiles[0]!.notifications = false;
  store.profiles[0]!.bot_blocked = true;
  const r = await (await tick()).json();
  assertEquals([r.night_topics, r.topics_started, r.digests], [1, 0, 0]);
  assertEquals(store.jobs.map((j) => [j.kind, j.payload]), [["topics", { day: "2026-11-17", night: true }]]);
  assertEquals(store.topics.length, 3);
  assertEquals((await (await tick()).json()).night_topics, 0, "once: the topics are there now");
});

Deno.test("no night topics: seen over 3 days ago, outside 05:00–06:00, topics already there, a topics job queued", async () => {
  assertEquals(SEEN_DAYS, 3);
  const old = await seenSetup("2026-11-16T23:10:00Z", "2026-11-12T22:00:00Z");
  assertEquals((await (await old.tick()).json()).night_topics, 0);
  assertEquals(old.store.jobs.length, 0);

  for (const at of ["2026-11-16T22:59:00Z", "2026-11-17T00:00:00Z"]) { // 04:59 and 06:00
    const s = await seenSetup(at);
    assertEquals((await (await s.tick()).json()).night_topics, 0, at);
    assertEquals(s.store.jobs.length, 0, at);
  }

  const has = await seenSetup("2026-11-16T23:10:00Z");
  await has.store.insertTopics("u1", [{ day: "2026-11-17", title: "Тема", why: "Почему", color: "a", source: "niche" }]);
  assertEquals((await (await has.tick()).json()).night_topics, 0);

  const queued = await seenSetup("2026-11-16T23:10:00Z");
  await queued.store.createJob("u1", "topics", {});
  assertEquals((await (await queued.tick()).json()).night_topics, 0);
  assertEquals(queued.store.jobs.length, 1);
});

Deno.test("no night topics while paid calls are paused or the cap is spent, and no error", async () => {
  const paused = await seenSetup("2026-11-16T23:10:00Z");
  paused.store.settings.paused = true;
  const r1 = await paused.tick();
  assertEquals(r1.status, 200);
  assertEquals((await r1.json()).night_topics, 0);
  assertEquals(paused.store.jobs.length, 0);

  const cap = await seenSetup("2026-11-16T23:10:00Z");
  cap.store.settings.monthly_cap_usd = 0;
  const r2 = await cap.tick();
  assertEquals(r2.status, 200);
  assertEquals((await r2.json()).night_topics, 0);
  assertEquals(cap.store.jobs.length, 0);
});

Deno.test("the night's research run still going: no niche topics before 05:50, at 05:50 they are written", async () => {
  const { store, tick, setNow } = await seenSetup("2026-11-16T21:05:00Z"); // 03:05: the nightly run starts
  await store.createRun("u1", "nightly");
  setNow("2026-11-16T23:20:00Z"); // 05:20
  assertEquals((await (await tick()).json()).night_topics, 0);
  setNow("2026-11-16T23:50:00Z"); // 05:50
  assertEquals((await (await tick()).json()).night_topics, 1);
  assertEquals(store.jobs.map((j) => j.payload), [{ day: "2026-11-17", night: true }]);
});

Deno.test("digest_time 05:30: one topics job (the night one); the digest waits for it, then goes with the topics", async () => {
  const { store, tg, deps, tick } = await seenSetup("2026-11-16T23:30:00Z");
  store.profiles[0]!.digest_time = "05:30:00";
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const base = deps.writer;
  deps.writer = { ...base, topics: async (p, day, ideas) => (await gate, base.topics(p, day, ideas)) };
  // The first tick without settling: the night job is still writing.
  const r1 = await (await handleTick(new Request("https://x/", { method: "POST", headers: { "x-cron-secret": "s3cret" } }), deps)).json();
  assertEquals([r1.night_topics, r1.topics_started, r1.digests], [1, 0, 0]);
  assertEquals(tg.sent.length, 0);
  release();
  const r2 = await (await tick()).json(); // the night job finishes during this tick or right after it
  const r3 = await (await tick()).json();
  assertEquals(r2.digests + r3.digests, 1);
  assertEquals(store.jobs.length, 1, "no second topics job for the digest");
  assert(tg.sent.at(-1)!.text.includes(store.topics[0]!.title), tg.sent.at(-1)!.text);
});

Deno.test("someone first seen at 08:00: no night topics; the digest prepares them as before (digest: true)", async () => {
  const { store, tick, setNow } = await setup("2026-11-16T23:10:00Z"); // 05:10, never seen yet
  assertEquals((await (await tick()).json()).night_topics, 0);
  store.lastSeen.set("u1", "2026-11-17T02:00:00Z"); // 08:00
  setNow("2026-11-17T03:01:00Z"); // 09:01
  const r = await (await tick()).json();
  assertEquals([r.night_topics, r.topics_started], [0, 1]);
  assertEquals(store.jobs.map((j) => j.payload), [{ day: "2026-11-17", digest: true }]);
});

Deno.test("stuck jobs are picked up: queued over a minute, running over three", async () => {
  const { store, tick, setNow } = await setup("2026-11-17T06:00:00Z");
  store.profiles[0]!.notifications = false; // only the stuck job here, no digest topics
  const j = await store.createJob("u1", "script", { brief: "про утро" });
  setNow("2026-11-17T06:00:30Z");
  await tick();
  assertEquals(store.jobs[0]!.state, "queued"); // too fresh
  setNow("2026-11-17T06:01:30Z");
  const r = await (await tick()).json();
  assertEquals(r.rerun, 1);
  assertEquals(store.jobs.find((x) => x.id === j.id)!.state, "done");
  assertEquals(store.scripts.length, 1);
});

Deno.test("localTime is HH:MM in the blogger's timezone", () => {
  assertEquals(localTime(new Date("2026-11-17T03:05:00Z"), "Asia/Bishkek"), "09:05");
  assertEquals(localTime(new Date("2026-11-17T03:05:00Z"), "Asia/Almaty"), "08:05");
});

Deno.test("too late for a morning digest (over two hours after digest_time): skipped today, no Opus call, nothing sent", async () => {
  const { store, tg, tick } = await setup("2026-11-17T15:17:00Z"); // 21:17 in Bishkek, digest at 09:00
  await tick();
  assertEquals([store.jobs.length, tg.sent.length], [0, 0]);
  assertEquals(store.profiles[0]!.digest_sent_on, "2026-11-17");
});

Deno.test("inside the window (09:00–11:00) the digest is still prepared", async () => {
  const { store, tick } = await setup("2026-11-17T04:59:00Z"); // 10:59 local
  const r = await (await tick()).json();
  assertEquals(r.topics_started, 1);
  assertEquals(store.jobs.length, 1);
});

Deno.test("the nightly run starts at 03:00 local, once a night, and steps one state per tick (§9.6.3)", async () => {
  const { store, tick, setNow } = await setup("2026-11-16T20:50:00Z", { research: true }); // 02:50 in Bishkek
  assertEquals((await (await tick()).json()).research_started, 0);

  setNow("2026-11-16T21:00:00Z"); // 03:00: the run starts and its first step goes right away
  assertEquals((await (await tick()).json()).research_started, 1);
  assertEquals(store.runs.length, 1);
  assertEquals(store.runs[0]!.kind, "nightly");
  assertEquals(store.runs[0]!.state, "collecting");

  setNow("2026-11-16T21:00:20Z"); // 20 s later: the run was just touched, no second step and no second run
  const r = await (await tick()).json();
  assertEquals([r.research_steps, r.research_started], [0, 0]);

  for (let m = 1; m <= 6 && store.runs[0]!.state !== "done"; m++) {
    setNow(new Date(Date.parse("2026-11-16T21:00:00Z") + m * 60_000).toISOString());
    await tick();
  }
  assertEquals(store.runs[0]!.state, "done");
  assertEquals(store.runs.length, 1);
  assertEquals(store.usage.filter((u) => u.kind === "apify").length, 1, "Apify started once");
});

Deno.test("the morning digest tells about the night: «Ночью разобрала N роликов. Залетают три темы…» (§13)", async () => {
  const { store, tg, tick, setNow } = await setup("2026-11-16T21:00:00Z", { research: true });
  for (let m = 0; m <= 6; m++) {
    setNow(new Date(Date.parse("2026-11-16T21:00:00Z") + m * 60_000).toISOString());
    await tick();
  }
  assertEquals(store.runs[0]!.state, "done");
  setNow("2026-11-17T03:01:00Z"); // 09:01: research topics are there, so no niche job, the digest goes at once
  const r = await (await tick()).json();
  assertEquals([r.topics_started, r.digests], [0, 1]);
  assertEquals(store.jobs.length, 0);
  assertEquals(tg.sent[0]!.text,
    "Доброе утро. Ночью разобрала 30 роликов. Залетают три темы: Утро за 30 секунд; Один шаг вместо десяти; Результат в начале. Сценарии готовы.");
});

Deno.test("the digest waits up to an hour for the night's analysis, then goes by niche (F-51)", async () => {
  const slow: Analyzer = { ...createMockAnalyzer(), poll: () => Promise.resolve("in_progress") };
  const { store, tg, tick, setNow } = await setup("2026-11-16T21:00:00Z", { research: true, analyzer: slow });
  for (let m = 0; m <= 6; m++) {
    setNow(new Date(Date.parse("2026-11-16T21:00:00Z") + m * 60_000).toISOString());
    await tick();
  }
  assertEquals(store.runs[0]!.state, "analyzing");
  setNow("2026-11-17T03:01:00Z"); // 09:01: the batch has not ended yet
  await tick();
  assertEquals(tg.sent.length, 0);
  assertEquals(store.jobs.length, 0);

  setNow("2026-11-17T04:00:00Z"); // 10:00: an hour later the niche topics are prepared, the digest follows
  assertEquals((await (await tick()).json()).topics_started, 1);
  setNow("2026-11-17T04:01:00Z");
  await tick();
  assertEquals(tg.sent.length, 1);
  assert(tg.sent[0]!.text.startsWith("Доброе утро. Три темы на сегодня: "));
});

Deno.test("the monthly cap (F-58): the owner hears at 50, 80 and 100 % once each; a raised cap notifies again", async () => {
  // 01:00 UTC: no digest window in Bishkek, so only the cap notes are sent
  const { store, tg, deps, tick } = await setup("2026-11-17T01:00:00Z");
  deps.ownerIds = [900];
  await store.addUsage({ user_id: "u1", kind: "llm_live", units: {}, cost_usd: 10 });
  let r = await (await tick()).json();
  assertEquals([r.cap_notes, tg.sent.length], [0, 0]);

  await store.addUsage({ user_id: "u1", kind: "apify", units: {}, cost_usd: 6 }); // 16 of 30: half
  r = await (await tick()).json();
  assertEquals(r.cap_notes, 1);
  assertEquals(tg.last().chatId, 900);
  assert(tg.last().text.includes("половина потолка 30,00 $"), tg.last().text);
  await tick();
  assertEquals(tg.sent.length, 1, "once per level");

  await store.addUsage({ user_id: "u1", kind: "apify", units: {}, cost_usd: 9 }); // 25: 80 %
  await tick();
  assert(tg.last().text.includes("80% потолка") && tg.last().text.includes("1 декабря"), tg.last().text);

  await store.addUsage({ user_id: "u1", kind: "apify", units: {}, cost_usd: 6 }); // 31: the cap
  await tick();
  assert(tg.last().text.includes("Потолок 30,00 $ достигнут"), tg.last().text);
  await tick();
  assertEquals(tg.sent.length, 3);

  store.settings.monthly_cap_usd = 60; // /cap 60: 31 of 60 is half of the new cap
  await tick();
  assertEquals(tg.sent.length, 4);
  assert(tg.last().text.includes("половина потолка 60,00 $"), tg.last().text);
});

// --- night summaries (smarter Efi, F-54a) -----------------------------------------------------------------

function countingLlm(result: Partial<import("../_shared/claude.ts").LlmResult> = {}) {
  const calls: import("../_shared/claude.ts").LlmRequest[] = [];
  const llm: import("../_shared/claude.ts").LlmClient = {
    stream(req) {
      calls.push(req);
      return Promise.resolve({
        content: [{ type: "text", text: "Блогер придумал сторис про утро." }], stopReason: "end_turn",
        usage: { input_tokens: 900, output_tokens: 60 }, ...result,
      } as import("../_shared/claude.ts").LlmResult);
    },
  };
  return { llm, calls };
}

/** A blogger who talked yesterday (local), seen recently. */
async function summarySetup(nowIso: string, opts: { timezone?: string; said?: [string, "user" | "assistant", string][]; llm?: ReturnType<typeof countingLlm> } = {}) {
  const s = await setup(nowIso);
  const c = opts.llm ?? countingLlm();
  s.deps.llm = c.llm;
  s.deps.model = "claude-haiku-5-5";
  const p = (await s.store.getProfileById("u1"))!;
  p.timezone = opts.timezone ?? "Asia/Bishkek";
  for (const [at, role, text] of opts.said ?? [["2026-12-04T10:00:00Z", "user", "давай придумаем сторис про утро"], ["2026-12-04T10:00:05Z", "assistant", "Давай."]]) {
    s.setNow(at);
    await s.store.insertMessage({ user_id: "u1", role, text, via: "text" });
  }
  await s.store.patchProfile("u1", { last_seen_at: "2026-12-04T10:00:05Z" });
  s.setNow(nowIso);
  return { ...s, calls: c.calls };
}

// 21:30 UTC = 03:30 on 5 December in Bishkek: yesterday there is 4 December
const BISHKEK_0330 = "2026-12-04T21:30:00Z";

Deno.test("night summary: 03:30 local, yesterday's talk -> one call, the summary of the local day, usage as llm_live", async () => {
  const { store, tick, calls } = await summarySetup(BISHKEK_0330);
  const r = await (await tick()).json();
  assertEquals(calls.length, 1);
  assertEquals(r.summaries, 1);
  assertEquals((await store.daySummaries("u1", "2026-11-01", 7)).map((d) => [d.day, d.text]), [["2026-12-04", "Блогер придумал сторис про утро."]]);
  assertEquals(calls[0]!.model, "claude-haiku-5-5");
  assert(JSON.stringify(calls[0]!.messages).includes("давай придумаем сторис"));
  assertEquals(store.usage.filter((u) => u.kind === "llm_live" && u.user_id === "u1").length, 1);
  await tick();
  assertEquals(calls.length, 1, "the summary exists: no second call");
});

Deno.test("night summary: the day is the blogger's local one (New York)", async () => {
  // 08:30 UTC = 03:30 in New York; 02:00 UTC on 5 December is 21:00 on 4 December there
  const { store, tick, calls } = await summarySetup("2026-12-05T08:30:00Z", {
    timezone: "America/New_York", said: [["2026-12-05T02:00:00Z", "user", "сняла ролик про ужин"]],
  });
  await tick();
  assertEquals(calls.length, 1);
  assertEquals((await store.daySummaries("u1", "2026-11-01", 7)).map((d) => d.day), ["2026-12-04"]);
});

Deno.test("night summary: nothing outside 03:00–05:00, with a summary already, or with only Efi's lines", async () => {
  for (const at of ["2026-12-04T20:59:00Z", "2026-12-04T23:00:00Z"]) { // 02:59 and 05:00 local
    const { tick, calls } = await summarySetup(at);
    await tick();
    assertEquals(calls.length, 0, at);
  }
  const done = await summarySetup(BISHKEK_0330);
  await done.store.saveDaySummary("u1", "2026-12-04", "Уже есть.");
  await done.tick();
  assertEquals(done.calls.length, 0, "already summarized");
  const efiOnly = await summarySetup(BISHKEK_0330, { said: [["2026-12-04T10:00:00Z", "assistant", "Сценарий «Утро» готов."]] });
  await efiOnly.tick();
  assertEquals(efiOnly.calls.length, 0, "only Efi spoke");
  const before = await summarySetup(BISHKEK_0330, { said: [["2026-12-03T17:00:00Z", "user", "это было позавчера"]] });
  await before.tick();
  assertEquals(before.calls.length, 0, "nothing yesterday");
});

Deno.test("night summary: none when paid calls are paused or the cap is spent, none for a day of hard words", async () => {
  const paused = await summarySetup(BISHKEK_0330);
  paused.store.settings.paused = true;
  await paused.tick();
  assertEquals(paused.calls.length, 0, "paused");
  const capped = await summarySetup(BISHKEK_0330);
  capped.store.settings.monthly_cap_usd = 0;
  await capped.tick();
  assertEquals(capped.calls.length, 0, "cap");
  const hard = await summarySetup(BISHKEK_0330, {
    said: [["2026-12-04T10:00:00Z", "user", "давай темы"], ["2026-12-04T15:00:00Z", "user", "не хочу жить"]],
  });
  await hard.tick();
  assertEquals(hard.calls.length, 0, "privacy over memory");
  assertEquals(await hard.store.hasDaySummary("u1", "2026-12-04"), false);
});

Deno.test("night summary: at most 5 calls a tick; a refusal saves nothing but the spend, and is not retried endlessly", async () => {
  const { store, tick, calls } = await summarySetup(BISHKEK_0330);
  for (let i = 2; i <= 7; i++) {
    const id = `u${i}`;
    await store.createProfile({ id, telegram_id: 700 + i, tg_username: null, first_name: null, display_name: null, is_owner: false, invited_by: null, invite_code: null, locale: "ru" });
    store.now = () => new Date("2026-12-04T11:00:00Z");
    await store.insertMessage({ user_id: id, role: "user", text: "привет", via: "voice" });
    await store.patchProfile(id, { last_seen_at: "2026-12-04T11:00:00Z" });
  }
  store.now = () => new Date(BISHKEK_0330);
  await tick();
  assertEquals(calls.length, 5);
  await tick();
  assertEquals(calls.length, 7, "the other two on the next tick");

  const refused = await summarySetup(BISHKEK_0330, { llm: countingLlm({ stopReason: "refusal" }) });
  await refused.tick();
  assertEquals(refused.calls.length, 1);
  assertEquals(await refused.store.hasDaySummary("u1", "2026-12-04"), false);
  assertEquals(refused.store.usage.filter((u) => u.kind === "llm_live").length, 1);
  for (let i = 0; i < 5; i++) await refused.tick();
  assertEquals(refused.calls.length, 3, "three tries a night at most");
});

Deno.test("night summary: a summary the blogger forgot that night does not come back on the next tick", async () => {
  const { store, tick, calls } = await summarySetup(BISHKEK_0330);
  await tick();
  assertEquals(calls.length, 1);
  const [s] = await store.daySummaries("u1", "2026-11-01", 7);
  assert(await store.deleteDaySummary("u1", s!.id), "forgotten in the settings or by voice");
  for (let i = 0; i < 4; i++) await tick();
  assertEquals(calls.length, 1, "no second summary of a forgotten day");
  assertEquals(await store.hasDaySummary("u1", "2026-12-04"), false);
});

Deno.test("night summary: an answer naming weight, a diagnosis or hard words is not stored (the policy's promise); spend recorded", async () => {
  for (const text of [
    "Блогер весит 70 кг и хочет похудеть к лету.",
    "Блогер рассказала про булимию и сняла сторис.",
    "Блогер сказала, что не хочет жить.",
    "Блогер переживала из-за веса.",
  ]) {
    const s = await summarySetup(BISHKEK_0330, { llm: countingLlm({ content: [{ type: "text", text }] }) });
    await s.tick();
    assertEquals(await s.store.hasDaySummary("u1", "2026-12-04"), false, text);
    assertEquals(s.store.usage.filter((u) => u.kind === "llm_live").length, 1, text);
  }
  const fine = await summarySetup(BISHKEK_0330, { llm: countingLlm({ content: [{ type: "text", text: "Блогер весело сняла всю распаковку." }] }) });
  await fine.tick();
  assertEquals(await fine.store.hasDaySummary("u1", "2026-12-04"), true, "«весело», «всю» are not weight");
});

Deno.test("night summary: a store error in the summaries step does not stop the cleanup", async () => {
  const { store, tick, deps } = await summarySetup(BISHKEK_0330);
  let cleaned = false;
  deps.cleanup = () => {
    cleaned = true;
    return Promise.resolve();
  };
  store.summaryCandidates = () => Promise.reject(new Error("relation day_summaries does not exist"));
  const res = await tick();
  assertEquals(res.status, 200);
  assert(cleaned, "cleanup ran");
});

Deno.test("night topics whose writing fails are tried twice a night, not every minute (the day's script jobs stay for the blogger)", async () => {
  const { store, deps, tick, setNow } = await seenSetup("2026-11-16T23:10:00Z"); // 05:10
  deps.writer = createMockWriter({ failOn: /еда/ });
  for (let m = 10; m < 25; m++) {
    setNow(`2026-11-16T23:${m}:00Z`);
    await tick();
  }
  assertEquals(store.jobs.map((j) => [j.kind, j.state]), [["topics", "failed"], ["topics", "failed"]]);
  assertEquals(NIGHT_TOPIC_TRIES, 2);
});
