import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1";
import {
  createMockFrameChecker,
  FRAME_CHECK_SCHEMA,
  FRAME_CHECK_SYSTEM,
  FrameCheckError,
  frameCheckPrompt,
  validateFrameCheck,
} from "./frame-check.ts";

const good = {
  summary: "Почти идеально! Убери кружку слева — и начинаем.",
  checks: [
    { key: "light", ok: true, note: "Мягкий, с окна сбоку.", cell: 3 },
    { key: "background", ok: false, note: "Кружка в кадре слева внизу.", cell: 7 },
    { key: "face", ok: true, note: "Там, куда смотрят в Reels.", cell: 2 },
  ],
};

Deno.test("validateFrameCheck keeps a good answer", () => {
  assertEquals<unknown>(validateFrameCheck(good), good);
});

Deno.test("validateFrameCheck clips long texts, drops cells outside 1..9, puts the checks in order", () => {
  const v = validateFrameCheck({
    summary: "я".repeat(200),
    checks: [
      { key: "face", ok: true, note: "н".repeat(100), cell: 2.5 },
      { key: "light", ok: true, note: "Свет", cell: 0 },
      { key: "background", ok: false, note: "Фон", cell: 10 },
    ],
  });
  assertEquals([...v.summary].length, 120);
  assertEquals(v.checks.map((c) => c.key), ["light", "background", "face"]);
  assertEquals([...v.checks[2]!.note].length, 60);
  assertEquals(v.checks.map((c) => c.cell), [null, null, null]);
});

Deno.test("validateFrameCheck refuses a missing check, an extra key, a wrong shape", () => {
  assertThrows(() => validateFrameCheck({ ...good, checks: good.checks.slice(0, 2) }), FrameCheckError);
  assertThrows(() => validateFrameCheck({ ...good, checks: [...good.checks.slice(0, 2), { ...good.checks[2], key: "smile" }] }), FrameCheckError);
  assertThrows(() => validateFrameCheck({ ...good, checks: [...good.checks, good.checks[0]] }), FrameCheckError);
  assertThrows(() => validateFrameCheck({ ...good, summary: " " }), FrameCheckError);
  assertThrows(() => validateFrameCheck(null), FrameCheckError);
});

Deno.test("the instruction never talks about looks and knows the upper third", () => {
  for (const w of ["внешност", "тел", "одежд", "макияж", "верхней трети"]) assert(FRAME_CHECK_SYSTEM.includes(w), w);
  assert(frameCheckPrompt("sarcastic") !== frameCheckPrompt("strict"));
  assertEquals(FRAME_CHECK_SCHEMA.required, ["summary", "checks"]);
});

Deno.test("the mock checker answers the same every time, or fails when asked", async () => {
  const r = await createMockFrameChecker().check(new Uint8Array([0xff, 0xd8]), "friendly");
  assertEquals(r.value, {
    summary: "Почти идеально! Убери кружку слева — и начинаем.",
    checks: [
      { key: "light", ok: true, note: "Мягкий, с окна сбоку. Лицо не в тени.", cell: 3 },
      { key: "background", ok: false, note: "Кружка в кадре слева внизу.", cell: 7 },
      { key: "face", ok: true, note: "Там, куда смотрят в Reels.", cell: 2 },
    ],
  });
  let failed = false;
  await createMockFrameChecker({ fail: true }).check(new Uint8Array([0xff, 0xd8]), "friendly").catch((e) => (failed = e instanceof FrameCheckError));
  assert(failed);
});
