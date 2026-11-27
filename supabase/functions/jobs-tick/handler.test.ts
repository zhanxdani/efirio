import { assert, assertEquals } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import { createMockAnalyzer, createMockCollector, createMockTranscriber, MOCK_ACCOUNTS } from "../_shared/research.ts";
import type { Analyzer } from "../_shared/research.ts";
import { MemoryStore, RecordingTg } from "../_shared/testing.ts";
import { handleTick, localTime } from "./handler.ts";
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
  assertEquals(tg.sent[0]!.keyboard?.inline_keyboard[0]?.[0]?.url, "https://lefiria.vercel.app");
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
