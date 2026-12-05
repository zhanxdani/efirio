// app-actions frame_check (laptop studio, «Проверь кадр»): one frame, Haiku, 12 an hour, nothing stored.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import { createMockFrameChecker } from "../_shared/frame-check.ts";
import { MemoryStore, RecordingTg } from "../_shared/testing.ts";
import { handleAppActions } from "./handler.ts";
import type { ActionDeps } from "./handler.ts";

const NOW = new Date("2026-12-05T06:00:00Z");
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);

async function setup(over: Partial<ActionDeps> = {}) {
  const store = new MemoryStore();
  store.now = () => NOW;
  await store.createProfile({
    id: "u1", telegram_id: 1, tg_username: null, first_name: "А", display_name: "А",
    is_owner: false, invited_by: null, invite_code: null, locale: "ru",
  });
  const deps: ActionDeps = {
    store,
    authenticate: (req) => Promise.resolve(req.headers.get("authorization") === "Bearer u1" ? "u1" : null),
    now: () => NOW,
    writer: createMockWriter(),
    tg: new RecordingTg(),
    background: () => {},
    frameChecker: createMockFrameChecker(),
    ...over,
  };
  return { store, deps };
}

function check(deps: ActionDeps, frame: Uint8Array = JPEG) {
  const fd = new FormData();
  fd.set("action", "frame_check");
  fd.set("frame", new Blob([new Uint8Array(frame)], { type: "image/jpeg" }), "f.jpg");
  return handleAppActions(new Request("https://x/", { method: "POST", headers: { authorization: "Bearer u1" }, body: fd }), deps);
}

const code = async (r: Response) => [r.status, ((await r.json()) as { error?: { code: string } }).error?.code];

Deno.test("frame_check answers by the schema, records one llm_live usage and stores no frame", async () => {
  const { deps, store } = await setup();
  const res = await check(deps);
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.check.checks.map((c: { key: string }) => c.key), ["light", "background", "face"]);
  assertEquals(body.check.summary, "Почти идеально! Убери кружку слева — и начинаем.");
  assertEquals(store.usage.map((u) => u.kind), ["llm_live"]);
  assertEquals(store.locations.length, 0);
  assertEquals(store.messages.length, 0);
});

Deno.test("frame_check refuses what is not a JPEG up to 150 KB", async () => {
  const { deps } = await setup();
  assertEquals(await code(await check(deps, new TextEncoder().encode("<svg/>"))), [400, "invalid"]);
  const big = new Uint8Array(150_001);
  big.set(JPEG);
  assertEquals(await code(await check(deps, big)), [400, "invalid"]);
});

Deno.test("frame_check stops on pause and at the monthly cap", async () => {
  const { deps, store } = await setup();
  store.settings.paused = true;
  assertEquals(await code(await check(deps)), [429, "paused"]);
  store.settings.paused = false;
  store.settings.monthly_cap_usd = 0;
  assertEquals(await code(await check(deps)), [429, "cap_reached"]);
});

Deno.test("the 13th check within an hour is rate_limited", async () => {
  const { deps } = await setup();
  for (let i = 0; i < 12; i++) assertEquals((await check(deps)).status, 200, `check ${i + 1}`);
  assertEquals(await code(await check(deps)), [429, "rate_limited"]);
});

Deno.test("a failed check is check_failed (502); without a checker the action is not_available", async () => {
  const failing = await setup({ frameChecker: createMockFrameChecker({ fail: true }) });
  assertEquals(await code(await check(failing.deps)), [502, "check_failed"]);
  assertEquals(failing.store.usage.length, 0);
  const none = await setup({ frameChecker: undefined });
  assertEquals(await code(await check(none.deps)), [501, "not_available"]);
});

Deno.test("location_save still works next to frame_check", async () => {
  const { deps, store } = await setup();
  const fd = new FormData();
  fd.set("action", "location_save");
  fd.set("name", "кухня");
  fd.set("frame", new Blob([JPEG], { type: "image/jpeg" }), "f.jpg");
  const res = await handleAppActions(new Request("https://x/", { method: "POST", headers: { authorization: "Bearer u1" }, body: fd }), deps);
  assertEquals(res.status, 200);
  assert(store.locations.length === 1);
});
