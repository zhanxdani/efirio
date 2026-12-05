import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import { createMockWriter, SCRIPT_SCHEMA, validateScript, validateTopics, WRITER_SYSTEM, WriterError } from "./content.ts";
import { ANALYSIS_SYSTEM, createMockAnalyzer } from "./research.ts";
import { digestText, jobDoneLine, localMidnightIso, scriptText } from "./content-service.ts";
import { matchCommand } from "./shoot.ts";
import type { JobRow } from "./types.ts";

const good = {
  title: "Моё утро",
  hook: "Вот что я делаю первым делом.",
  beats: [{ label: "кадр 1", text: "Будильник." }, { label: "кадр 2", text: "Вода." }, { label: "итог", text: "Улыбка." }],
  cta: "Сохрани.",
  duration_sec: 30,
};

Deno.test("validateScript keeps a good script, clips long text, bounds the duration, drops beats over six", () => {
  assertEquals(validateScript(good), good);
  const long = validateScript({ ...good, title: "я".repeat(200), duration_sec: 999, beats: Array.from({ length: 9 }, (_, i) => ({ label: `b${i}`, text: "t" })) });
  assertEquals([...long.title].length, 120);
  assertEquals(long.duration_sec, 180);
  assertEquals(long.beats.length, 6);
});

Deno.test("validateScript refuses what cannot be shot: fewer than 3 beats, empty hook, wrong shapes", () => {
  assertThrows(() => validateScript({ ...good, beats: good.beats.slice(0, 2) }), WriterError);
  assertThrows(() => validateScript({ ...good, hook: " " }), WriterError);
  assertThrows(() => validateScript({ ...good, beats: "нет" }), WriterError);
  assertThrows(() => validateScript(null), WriterError);
});

Deno.test("validateTopics needs three topics, each with a valid script", () => {
  const t = { title: "Тема", why: "Почему", script: good };
  assertEquals(validateTopics({ topics: [t, t, t, t] }).length, 3);
  assertThrows(() => validateTopics({ topics: [t, t] }), WriterError);
  assertThrows(() => validateTopics({ topics: [t, t, { ...t, script: { ...good, beats: [] } }] }), WriterError);
});

Deno.test("teleprompter commands: short phrases only, «снято» wins over «дальше»", () => {
  assertEquals(matchCommand("Дальше"), "next");
  assertEquals(matchCommand("следующий шаг"), "next");
  assertEquals(matchCommand("назад, пожалуйста"), "back");
  assertEquals(matchCommand("снято, дальше"), "shot");
  assertEquals(matchCommand("Стоп"), "stop");
  assertEquals(matchCommand("вперёд"), "next");
  assertEquals(matchCommand("а теперь я расскажу, что будет дальше в этом рецепте плова"), null); // the video's own words
  assertEquals(matchCommand("привет"), null);
  assertEquals(matchCommand("недальше"), null);
});

Deno.test("local midnight in the blogger's timezone", () => {
  // 10:00 UTC = 16:00 in Bishkek (UTC+6) -> local midnight is 18:00 UTC of the day before
  assertEquals(localMidnightIso(new Date("2026-11-17T10:00:00Z"), "Asia/Bishkek"), "2026-11-16T18:00:00.000Z");
  // 20:00 UTC = 02:00 next day in Bishkek -> midnight is 18:00 UTC the same day
  assertEquals(localMidnightIso(new Date("2026-11-17T20:00:00Z"), "Asia/Bishkek"), "2026-11-17T18:00:00.000Z");
});

Deno.test("texts for Telegram (§13): script, digest by niche, job done", () => {
  const t = scriptText(good);
  assert(t.startsWith("Моё утро\n\nХук: Вот что я делаю первым делом."));
  assert(t.includes("1. кадр 1: Будильник."));
  assert(t.endsWith("Призыв: Сохрани.\n≈ 30 сек"));
  assertEquals(digestText([{ title: "А" }, { title: "Б" }, { title: "В" }]), "Доброе утро. Три темы на сегодня: А; Б; В. Разбора конкурентов сегодня не было.");
  const job = (over: Partial<JobRow>): JobRow => ({
    id: 1, user_id: "u", kind: "script", payload: {}, state: "done", result: { title: "Утро" }, error: null, created_at: "", updated_at: "", ...over,
  });
  assertEquals(jobDoneLine(job({})), "Сценарий «Утро» готов.");
  assertEquals(jobDoneLine(job({ kind: "topics" })), "Темы на сегодня готовы, к каждой есть сценарий.");
  assert(jobDoneLine(job({ state: "failed" })).startsWith("Не получилось"));
});

Deno.test("job done lines vary by job id, so the same words do not sound every time", () => {
  const job = (over: Partial<JobRow>): JobRow => ({
    id: 1, user_id: "u", kind: "script", payload: {}, state: "done", result: { title: "Утро" }, error: null, created_at: "", updated_at: "", ...over,
  });
  for (const over of [{}, { kind: "topics" as const }, { kind: "revise" as const }, { state: "failed" as const }]) {
    const lines = new Set([1, 2, 3, 4, 5, 6].map((id) => jobDoneLine(job({ ...over, id }))));
    assert(lines.size >= 2, JSON.stringify(over));
  }
  for (const id of [1, 2, 3, 4, 5, 6]) {
    assert(jobDoneLine(job({ id })).includes("«Утро»"), "the script title is said");
    assert(jobDoneLine(job({ id, state: "failed" })).startsWith("Не получилось"));
  }
});

Deno.test("validateScript keeps a step split into what is shown and what is said", () => {
  const split = { ...good, beats: [{ label: "кадр 1", show: "Крупно чайник", text: "Ставлю чайник." }, ...good.beats.slice(1)] };
  assertEquals(validateScript(split).beats[0], { label: "кадр 1", show: "Крупно чайник", text: "Ставлю чайник." });
  const silent = { ...good, beats: [{ label: "нарезка", show: "Быстрая нарезка сборов", text: "" }, ...good.beats.slice(1)] };
  assertEquals(validateScript(silent).beats[0], { label: "нарезка", show: "Быстрая нарезка сборов", text: "" });
  assertThrows(() => validateScript({ ...good, beats: [{ label: "пусто", show: " ", text: "" }, ...good.beats.slice(1)] }), WriterError);
  assertThrows(() => validateScript({ ...good, beats: [{ label: "пусто", text: "" }, ...good.beats.slice(1)] }), WriterError);
  const long = validateScript({ ...good, beats: [{ label: "кадр 1", show: "к".repeat(300), text: "Слова." }, ...good.beats.slice(1)] });
  assertEquals([...(long.beats[0].show ?? "")].length, 200);
  assert(!("show" in validateScript(good).beats[0]), "no show key when the input had none");
});

Deno.test("mock writer and mock analysis give every beat a shown part and spoken words", async () => {
  const p = { niche: "мама", blog_tone: null, display_name: null, tone: "friendly" as const };
  const w = createMockWriter();
  const scripts = [
    ...(await w.topics(p, "2026-12-05")).value.map((t) => t.script),
    (await w.script(p, "утро")).value,
  ];
  const a = createMockAnalyzer();
  const { batchId } = await a.submit({ profile: p, day: "2026-12-05", strong: [], total: 0, accounts: ["a"] });
  scripts.push(...(await a.result(batchId, [])).value.topics.map((t) => t.script));
  for (const s of scripts) {
    for (const b of s.beats) {
      assert(b.show && b.show.trim(), `show in ${s.title}`);
      assert(b.text.trim() && !/говорю|объясняю|расскажи|покажи/i.test(b.text), `spoken words in ${s.title}: ${b.text}`);
    }
  }
});

Deno.test("scriptText for Telegram: what to say on the step line, what to show below it", () => {
  const withBeats = (b: { label: string; text: string; show?: string }) => scriptText({ ...good, beats: [b, ...good.beats.slice(1)] });
  const t = withBeats({ label: "кадр 1", show: "Крупно чайник", text: "Ставлю чайник." });
  assert(t.includes("1. кадр 1: Ставлю чайник.\n   В кадре: Крупно чайник\n2. кадр 2: Вода."), t);
  const old = withBeats({ label: "одежда", text: "Показываю вещи. Говорю: утром нет сил выбирать." });
  assert(old.includes("1. одежда: утром нет сил выбирать.\n   В кадре: Показываю вещи."), old);
  const silent = withBeats({ label: "нарезка", show: "Быстрая нарезка", text: "" });
  assert(silent.includes("1. нарезка: —\n   В кадре: Быстрая нарезка"), silent);
  assert(!scriptText(good).includes("В кадре:"), "no «В кадре» line when nothing is shown");
});

Deno.test("writer schema and prompts ask for exact spoken words", () => {
  const beat = SCRIPT_SCHEMA.properties.beats.items;
  assertEquals(beat.required, ["label", "show", "text"]);
  assert(WRITER_SYSTEM.includes("дословн"));
  assert(ANALYSIS_SYSTEM.includes("дословн"));
});
