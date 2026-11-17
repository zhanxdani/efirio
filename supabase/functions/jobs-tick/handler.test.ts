import { assert, assertEquals } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import { MemoryStore, RecordingTg } from "../_shared/testing.ts";
import { handleTick, localTime } from "./handler.ts";
import type { TickDeps } from "./handler.ts";

async function setup(nowIso: string) {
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
  };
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
