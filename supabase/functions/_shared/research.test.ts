// Stage 4 acceptance (SPEC §15) on fixtures: the first run over 3 test accounts reaches done with three topics
// and evidence reels; the nightly run takes only new reels; a collector failure gives topics by niche and a
// message to the owner; the cost of a run is recorded and matches the §10.5 estimate within 30 %.
import { assert, assertEquals, assertAlmostEquals, assertThrows } from "jsr:@std/assert@1";
import { createMockWriter, WriterError } from "./content.ts";
import {
  ANALYSIS_SCHEMA,
  APIFY_DATE,
  apifyDate,
  createMockAnalyzer,
  createMockCollector,
  createMockTranscriber,
  firstSeconds,
  median,
  MOCK_ACCOUNTS,
  MOCK_FAILING,
  MOCK_MISSING,
  MOCK_PRIVATE,
  parseApifyItems,
  perAccount,
  strongReels,
  validateAnalysis,
} from "./research.ts";
import { normalizeUsername, researchView, startRun, stepRun } from "./research-service.ts";
import { ideaIdFor, saveDayExtras } from "./content-service.ts";
import type { ResearchDeps } from "./research-service.ts";
import { MemoryStore, RecordingTg } from "./testing.ts";

const NOW = new Date("2026-11-17T21:30:00Z"); // 03:30 in Bishkek

async function setup(accounts: string[] = MOCK_ACCOUNTS) {
  let now = NOW;
  const store = new MemoryStore();
  store.now = () => now;
  const p = await store.createProfile({
    id: "u1", telegram_id: 777, tg_username: "aigerim", first_name: "Айгерим", display_name: "Айгерим",
    is_owner: false, invited_by: null, invite_code: null, locale: "ru",
  });
  p.niche = "еда";
  for (const a of accounts) await store.addCompetitor("u1", a);
  const tg = new RecordingTg();
  const background: Promise<unknown>[] = [];
  const deps: ResearchDeps = {
    store, collector: createMockCollector(() => now), transcriber: createMockTranscriber(), analyzer: createMockAnalyzer(),
    writer: createMockWriter(), tg, ownerIds: [1], now: () => now, background: (pr) => void background.push(pr),
  };
  const settle = async () => {
    while (background.length) await background.shift();
  };
  /** Steps a run until it ends (each step is one jobs-tick call). */
  const finish = async (runId: number) => {
    await settle();
    for (let i = 0; i < 20; i++) {
      const r = await store.getRun(runId);
      if (!r || r.state === "done" || r.state === "failed") return r;
      await stepRun(deps, runId);
      await settle();
    }
    throw new Error("run did not finish");
  };
  return { store, deps, tg, settle, finish, setNow: (iso: string) => (now = new Date(iso)) };
}

Deno.test("the strong-reel rule (§10.6): at least twice the median of the account, five reels needed", () => {
  assertEquals(median([1, 3, 2]), 2);
  assertEquals(median([1, 2, 3, 4]), 2.5);
  const v = (id: number, username: string, views: number) => ({ id, username, views });
  const rows = [v(1, "a", 10), v(2, "a", 10), v(3, "a", 10), v(4, "a", 20), v(5, "a", 21), v(6, "b", 100), v(7, "b", 900)];
  assertEquals([...strongReels(rows)], [4, 5]); // b has only two reels: no median yet
  assertEquals(perAccount(3, 70), 23);
});

Deno.test("usernames are normalized and checked (F-44)", () => {
  assertEquals(normalizeUsername("@Aidana.Vlog"), "aidana.vlog");
  assertEquals(normalizeUsername("https://www.instagram.com/dana_kz/"), "dana_kz");
  assertEquals(normalizeUsername("не аккаунт"), null);
  assertEquals(normalizeUsername("a".repeat(31)), null);
});

Deno.test("the first run over 3 test accounts reaches done with three topics and evidence reels (§15)", async () => {
  const { store, deps, finish } = await setup();
  const r = await startRun(deps, "u1", "first");
  assert(r.ok);
  const run = await finish(r.run.id);
  assertEquals(run!.state, "done");
  assertEquals(run!.stats!.collected, 30); // 10 per account, the fixture
  assertEquals(run!.stats!.strong, 6); // two strong reels per account
  assertEquals(run!.stats!.transcribed, 6);
  const topics = store.topics.filter((t) => t.source === "research");
  assertEquals(topics.length, 3);
  assertEquals(topics.map((t) => t.color), ["a", "b", "c"]);
  const strongIds = new Set(run!.stats!.analysis_ids);
  for (const t of topics) {
    assert((t.evidence_video_ids ?? []).length > 0, t.title);
    assert(t.evidence_video_ids!.every((id) => strongIds.has(id)), "evidence only from the strong reels");
  }
  assertEquals(store.scripts.filter((s) => topics.some((t) => t.id === s.topic_id)).length, 3);
  assert(store.competitors.every((c) => c.last_collected_at !== null));
  assert(store.videos.filter((v) => v.transcript).length === 6);
});

Deno.test("the cost of a run is recorded (apify, transcripts, the batch) and matches the §10.5 estimate within 30 %", async () => {
  const { store, deps, finish } = await setup();
  const r = await startRun(deps, "u1", "first");
  assert(r.ok);
  await finish(r.run.id);
  const by = (k: string) => store.usage.filter((u) => u.kind === k);
  assertEquals(by("apify")[0]!.units.results, 30);
  assertEquals(by("stt").length, 6);
  assert(by("stt").every((u) => u.units.research === 1)); // not the blogger's voice (migration 0011)
  assertEquals(by("llm_research").length, 1);
  assertEquals(by("llm_research")[0]!.units.batch, 1);
  const recorded = store.usage.reduce((s, u) => s + u.cost_usd, 0);
  // §10.5: Apify 2.6 $/1000 results; Scribe 0.0034 $/min; Opus 5.5 4/20 $ per 1M tokens, Batches half price.
  const estimate = (30 / 1000) * 2.6 + (6 * 30 / 60) * 0.0034 + ((12_000 * 4 + 5_000 * 20) / 1e6) * 0.5;
  assertAlmostEquals(recorded, estimate, estimate * 0.3);
  assert(await store.voiceSecondsToday("u1") === 0, "transcripts do not use up the voice limit");
});

Deno.test("the nightly run takes only new reels (§15)", async () => {
  const { store, deps, finish, setNow } = await setup();
  const first = await startRun(deps, "u1", "first");
  assert(first.ok);
  await finish(first.run.id);
  const before = store.videos.length;

  setNow("2026-11-18T21:30:00Z"); // the next night
  const night = await startRun(deps, "u1", "nightly");
  assert(night.ok);
  const run = await finish(night.run.id);
  assertEquals(run!.state, "done");
  assertEquals(run!.stats!.new, 6); // two new per account
  assertEquals(store.videos.length, before + 6);
  const fresh = new Set(store.videos.slice(before).map((v) => v.id));
  assert(run!.video_ids.every((id) => fresh.has(id)), "only new reels in this run");
  assert(store.usage.filter((u) => u.kind === "apify").at(-1)!.units.results === 6);
});

Deno.test("the nightly run after a real collection: the Postgres date (+00:00) reaches Apify as …Z", async () => {
  const { store, deps, finish, setNow } = await setup();
  const first = await startRun(deps, "u1", "first");
  assert(first.ok);
  await finish(first.run.id);
  // As PostgREST returns timestamptz: microseconds and an offset. Apify answered 400 on it (27.11.2026).
  for (const c of store.competitors) c.last_collected_at = "2026-11-17T21:30:00.123456+00:00";

  setNow("2026-11-18T21:30:00Z");
  const night = await startRun(deps, "u1", "nightly");
  assert(night.ok);
  const run = await finish(night.run.id);
  assertEquals(run!.error, null);
  assertEquals(run!.state, "done");
  assertEquals(run!.stats!.new, 6);
});

Deno.test("apifyDate: Postgres and JS timestamps become YYYY-MM-DDTHH:MM:SSZ, the form the actor accepts", () => {
  const cases: [string, string | null][] = [
    ["2026-11-26T22:00:00.123456+00:00", "2026-11-26T22:00:00Z"],
    ["2026-11-26 22:00:00+00", "2026-11-26T22:00:00Z"],
    ["2026-11-27T04:00:00+06:00", "2026-11-26T22:00:00Z"],
    ["2026-11-26T22:00:00.000Z", "2026-11-26T22:00:00Z"],
    ["вчера", null],
  ];
  for (const [x, want] of cases) {
    assertEquals(apifyDate(x), want, x);
    if (want) assert(APIFY_DATE.test(want));
  }
  assert(!APIFY_DATE.test("2026-11-26T22:00:00.123456+00:00"), "the raw Postgres form is what the actor rejected");
});

Deno.test("the analysis: the schema requires three named topics; fewer topics are an error, evidence only from the list", () => {
  assertEquals(ANALYSIS_SCHEMA.required.slice(0, 4), ["pattern", "topic_1", "topic_2", "topic_3"]);
  const script = {
    title: "Моё утро", hook: "Вот что я делаю первым делом.", cta: "Сохрани.", duration_sec: 30,
    beats: [{ label: "кадр 1", text: "Будильник." }, { label: "кадр 2", text: "Вода." }, { label: "итог", text: "Улыбка." }],
  };
  const t = (title: string, evidence: number[]) => ({ title, why: "Залетает.", evidence, script });
  const a = validateAnalysis({ pattern: " Результат в начале. ", topic_1: t("A", [1, 99]), topic_2: t("B", [2, 2]), topic_3: t("C", []) }, [1, 2]);
  assertEquals(a.pattern, "Результат в начале.");
  assertEquals(a.topics.map((x) => x.title), ["A", "B", "C"]);
  assertEquals(a.topics.map((x) => x.evidence), [[1], [2], []]);
  // A batch sent before the change still has the array.
  assertEquals(validateAnalysis({ pattern: "p", topics: [t("A", []), t("B", []), t("C", []), t("D", [])] }, []).topics.length, 3);
  assertThrows(() => validateAnalysis({ pattern: "p", topic_1: t("A", []), topic_2: t("B", []) }, []), WriterError, "got 2");
  assertThrows(() => validateAnalysis({ pattern: "p", topics: [t("A", [])] }, []), WriterError, "got 1");
});

Deno.test("validateAnalysis: story_1..3 become three stories, an older batch without them gives none; idea is an integer or null", () => {
  const script = {
    title: "Моё утро", hook: "Вот что я делаю первым делом.", cta: "Сохрани.", duration_sec: 30,
    beats: [{ label: "кадр 1", text: "Будильник." }, { label: "кадр 2", text: "Вода." }, { label: "итог", text: "Улыбка." }],
  };
  const t = (title: string, idea: unknown) => ({ title, why: "Залетает.", evidence: [], script, idea });
  const st = (show: string, text: string) => ({ show, text });
  const a = validateAnalysis({
    pattern: "p", topic_1: t("A", 2), topic_2: t("B", "x"), topic_3: t("C", null),
    story_1: st("Кухня", "Доброе утро."), story_2: st("Чай", "Сначала чай."), story_3: st("Окно", "Вот погода."),
  }, []);
  assertEquals(a.topics.map((x) => x.idea), [2, null, null]);
  assertEquals(a.stories, [st("Кухня", "Доброе утро."), st("Чай", "Сначала чай."), st("Окно", "Вот погода.")]);
  const old = validateAnalysis({ pattern: "p", topic_1: t("A", undefined), topic_2: t("B", undefined), topic_3: t("C", undefined) }, []);
  assertEquals(old.stories, []);
  assertEquals(old.topics.map((x) => x.title), ["A", "B", "C"]);
  assertEquals(ANALYSIS_SCHEMA.required, ["pattern", "topic_1", "topic_2", "topic_3", "story_1", "story_2", "story_3"]);
});

Deno.test("ideaIdFor: the idea number (from 1) to its id; out of the list or none → null", () => {
  assertEquals(ideaIdFor(2, [11, 12]), 12);
  assertEquals(ideaIdFor(1, [11, 12]), 11);
  assertEquals(ideaIdFor(3, [11, 12]), null);
  assertEquals(ideaIdFor(0, [11, 12]), null);
  assertEquals(ideaIdFor(null, [11, 12]), null);
  assertEquals(ideaIdFor(1, []), null);
});

Deno.test("the analysis takes an idea from the bank: ids kept at submit, idea_id on the topic, three stories of the day", async () => {
  const { store, deps, finish } = await setup();
  const { idea } = await store.addIdea("u1", "Плов за 20 минут");
  const r = await startRun(deps, "u1", "first");
  assert(r.ok);
  const run = await finish(r.run.id);
  assertEquals(run!.state, "done");
  assertEquals(run!.stats!.idea_ids, [idea!.id]);
  const topics = store.topics.filter((t) => t.source === "research");
  assertEquals(topics.map((t) => t.idea_id ?? null), [idea!.id, null, null]);
  assertEquals(store.ideaRows[0]!.used_topic_id, topics[0]!.id);
  const day = topics[0]!.day;
  const stories = await store.storiesForDay("u1", day);
  assertEquals(stories.map((s) => [s.n, s.status, s.topic_id]), [[1, "ready", null], [2, "ready", null], [3, "ready", null]]);
  assert(stories.every((s) => s.show.trim() && s.text.trim()));
  // Stories are written once a day: a second save (the niche job, a second run) adds none.
  await saveDayExtras(store, "u1", day, [], [{ show: "Другое", text: "Другое." }]);
  assertEquals((await store.storiesForDay("u1", day)).length, 3);
  assertEquals((await store.insertStories("u1", [{ day, n: 1, show: "Повтор", text: "Повтор." }])).length, 0, "a repeated (day, n) is skipped");
});

Deno.test("a blogger starts one run a day (F-45a): a failed run does not count, the next day and the owner are free", async () => {
  const { store, deps, finish, setNow } = await setup();
  const first = await startRun(deps, "u1", "first");
  assert(first.ok);
  await finish(first.run.id);
  assertEquals(await startRun(deps, "u1", "manual"), { ok: false, code: "daily_limit" });

  // Our failure is not the blogger's run: they may try again.
  store.runs.at(-1)!.state = "failed";
  const again = await startRun(deps, "u1", "manual");
  assert(again.ok);
  await finish(again.run.id);
  assertEquals(await startRun(deps, "u1", "manual"), { ok: false, code: "daily_limit" });

  // The nightly run is not limited by it.
  const night = await startRun(deps, "u1", "nightly");
  assert(night.ok);
  await finish(night.run.id);

  setNow("2026-11-18T19:00:00Z"); // 01:00 the next day in Bishkek
  const tomorrow = await startRun(deps, "u1", "manual");
  assert(tomorrow.ok);
  await finish(tomorrow.run.id);

  store.profiles.find((x) => x.id === "u1")!.is_owner = true;
  const owner = await startRun(deps, "u1", "manual");
  assert(owner.ok, "the owner is not limited");
});

Deno.test("a collector failure: the run fails, topics by niche («без разбора») and a message to the owner (F-51, §15)", async () => {
  const { store, deps, tg, finish } = await setup([...MOCK_ACCOUNTS, MOCK_FAILING]);
  const r = await startRun(deps, "u1", "first");
  assert(r.ok);
  const run = await finish(r.run.id);
  assertEquals(run!.state, "failed");
  assert(run!.error!.includes("сборщик"));
  assertEquals(store.topics.map((t) => t.source), ["niche", "niche", "niche"]);
  assertEquals(tg.sent.length, 1);
  assertEquals(tg.sent[0]!.chatId, 1);
  assert(tg.sent[0]!.text.startsWith("Разбор конкурентов не удался (@aigerim)"));
  assert(!store.usage.some((u) => u.kind === "llm_research"));
});

Deno.test("missing and closed accounts are marked; the others are collected", async () => {
  const { store, deps, finish } = await setup([MOCK_ACCOUNTS[0]!, MOCK_MISSING, MOCK_PRIVATE]);
  const r = await startRun(deps, "u1", "first");
  assert(r.ok);
  await finish(r.run.id);
  const status = Object.fromEntries(store.competitors.map((c) => [c.username, c.status]));
  assertEquals(status, { [MOCK_ACCOUNTS[0]!]: "active", [MOCK_MISSING]: "not_found", [MOCK_PRIVATE]: "private" });
  const view = await researchView(store, "u1", "Asia/Bishkek", NOW);
  assertEquals(view.competitors.filter((c) => c.status !== "active").length, 2);
});

Deno.test("no run without competitors, only one at a time, none at the cap", async () => {
  let s = await setup([]);
  assertEquals((await startRun(s.deps, "u1", "first")) as unknown, { ok: false, code: "no_competitors" });
  s = await setup();
  const r = await startRun(s.deps, "u1", "first");
  assert(r.ok);
  assertEquals(await startRun(s.deps, "u1", "manual"), { ok: false, code: "running" });
  s = await setup();
  s.store.settings.monthly_cap_usd = 0;
  assertEquals((await startRun(s.deps, "u1", "first")) as unknown, { ok: false, code: "cap_reached" });
});

Deno.test("the research scene: bars by date, strong ones coloured by the topic they prove (F-49)", async () => {
  const { store, deps, finish } = await setup();
  const r = await startRun(deps, "u1", "first");
  assert(r.ok);
  await finish(r.run.id);
  const v = await researchView(store, "u1", "Asia/Bishkek", NOW);
  assertEquals(v.count, 30);
  assertEquals(v.strong, 6);
  assertEquals(v.topics.length, 3);
  const dates = v.bars.map((b) => b.posted_at ?? "");
  assertEquals(dates, [...dates].sort());
  assert(v.bars.filter((b) => b.topic !== null).every((b) => b.strong));
  assert(v.bars.every((b) => !("video_url" in b))); // no media, no previews (F-49)
});

Deno.test("Apify items: reels by the owner, error items mark missing and closed accounts, plays before views", () => {
  const asked = ["aidana.vlog", "nobody_here_404", "closed_account"];
  const r = parseApifyItems([
    { shortCode: "C1", ownerUsername: "Aidana.Vlog", url: "https://www.instagram.com/reel/C1/", caption: "утро", timestamp: "2026-11-10T08:00:00.000Z", videoDuration: 31.4, videoPlayCount: 5000, videoViewCount: 10, likesCount: 300, commentsCount: 12, videoUrl: "https://cdn/v.mp4", audioUrl: "https://cdn/a.m4a" },
    { shortCode: "C1", ownerUsername: "aidana.vlog" }, // a duplicate
    { shortCode: "C2", ownerUsername: "someone_else" }, // not asked for
    { inputUrl: "https://www.instagram.com/nobody_here_404/", error: "not_found", errorDescription: "Page not found" },
    { inputUrl: "closed_account", error: "no_items", errorDescription: "Empty or private data for provided input" },
  ], asked);
  assertEquals(r.reels.length, 1);
  assertEquals(r.reels[0], {
    external_id: "C1", username: "aidana.vlog", url: "https://www.instagram.com/reel/C1/", caption: "утро",
    posted_at: "2026-11-10T08:00:00.000Z", duration_sec: 31, views: 5000, likes: 300, comments: 12, video_url: "https://cdn/a.m4a",
  });
  assertEquals(r.missing, ["nobody_here_404"]);
  assertEquals(r.private, ["closed_account"]);
});

Deno.test("Scribe by URL: only the words of the first 90 seconds are kept (F-47)", () => {
  const words = [{ text: "Привет", start: 0 }, { text: " ", start: 0.5, type: "spacing" }, { text: "мир", start: 89 }, { text: " конец", start: 95 }];
  assertEquals(firstSeconds("Привет мир конец", words, 90), "Привет мир");
  assertEquals(firstSeconds(" весь текст ", undefined, 90), "весь текст");
});
