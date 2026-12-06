// app-actions place_check and food_photo (pocket Efi §9, §10): one rear-camera frame, Haiku, nothing stored.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import { createMockFoodPhoto } from "../_shared/food-photo.ts";
import { createMockPlaceChecker } from "../_shared/place-check.ts";
import { MemoryStore, RecordingTg } from "../_shared/testing.ts";
import type { NutritionRow } from "../_shared/types.ts";
import { handleAppActions } from "./handler.ts";
import type { ActionDeps } from "./handler.ts";

const NOW = new Date("2026-12-05T06:00:00Z");
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
/** A frame big enough for the mock to see food (the mock: under 1500 bytes is not food). */
const PLATE = (() => {
  const b = new Uint8Array(5000);
  b.set(JPEG);
  return b;
})();
const FULL: NutritionRow = {
  sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 70, activity: "light", goal_weight_kg: 62, goal_date: "2027-06-01",
  daily_kcal: 1800, coaching: true,
};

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
    placeChecker: createMockPlaceChecker(),
    foodPhoto: createMockFoodPhoto(),
    ...over,
  };
  return { store, deps };
}

function send(deps: ActionDeps, action: string, frame: Uint8Array) {
  const fd = new FormData();
  fd.set("action", action);
  fd.set("frame", new Blob([new Uint8Array(frame)], { type: "image/jpeg" }), "f.jpg");
  return handleAppActions(new Request("https://x/", { method: "POST", headers: { authorization: "Bearer u1" }, body: fd }), deps);
}

const code = async (r: Response) => [r.status, ((await r.json()) as { error?: { code: string } }).error?.code];

Deno.test("place_check answers with the check, records one llm_live usage and stores nothing", async () => {
  const { deps, store } = await setup();
  const res = await send(deps, "place_check", JPEG);
  assertEquals(res.status, 200);
  const body = await res.json();
  assert(body.check.summary);
  assertEquals(body.check.marks.map((m: { key: string }) => m.key), ["light", "background"]);
  assertEquals(store.usage.map((u) => u.kind), ["llm_live"]);
  assertEquals([store.locations.length, store.photos.size, store.messages.length], [0, 0, 0]);
});

Deno.test("place_check: no checker 501, not a JPEG 400, paused 429, a failure 502, the 13th an hour 429", async () => {
  const none = await setup({ placeChecker: undefined });
  assertEquals(await code(await send(none.deps, "place_check", JPEG)), [501, "not_available"]);

  const { deps, store } = await setup();
  assertEquals(await code(await send(deps, "place_check", new TextEncoder().encode("<svg/>"))), [400, "invalid"]);
  store.settings.paused = true;
  assertEquals(await code(await send(deps, "place_check", JPEG)), [429, "paused"]);
  store.settings.paused = false;

  const failing = await setup({ placeChecker: createMockPlaceChecker({ fail: true }) });
  assertEquals(await code(await send(failing.deps, "place_check", JPEG)), [502, "check_failed"]);
  assertEquals(failing.store.usage.length, 0);

  for (let i = 0; i < 12; i++) assertEquals((await send(deps, "place_check", JPEG)).status, 200, `check ${i + 1}`);
  assertEquals(await code(await send(deps, "place_check", JPEG)), [429, "rate_limited"]);
});

Deno.test("food_photo logs the dishes as camera entries and answers with them and the ration", async () => {
  const { deps, store } = await setup();
  store.nutrition.set("u1", { ...FULL });
  const res = await send(deps, "food_photo", PLATE);
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(store.food.map((f) => f.source), ["camera", "camera"]);
  assertEquals(body.items.map((i: { id: number }) => i.id), store.food.map((f) => f.id));
  assertEquals(Object.keys(body.items[0]).sort(), ["id", "kcal", "name", "qty", "unit"]);
  const eaten = store.food.reduce((s, f) => s + f.kcal, 0);
  assertEquals(body.ration.eaten, eaten);
  assertEquals(body.ration.remaining, 1800 - eaten);
  assertEquals(body.soft, false);
  assertEquals(store.usage.map((u) => u.kind), ["llm_live"]);
});

Deno.test("food_photo: no food in the frame is not_food (422) and logs nothing", async () => {
  const { deps, store } = await setup();
  assertEquals(await code(await send(deps, "food_photo", JPEG)), [422, "not_food"]);
  assertEquals(store.food.length, 0);
  assertEquals(store.usage.map((u) => u.kind), ["llm_live"], "the look was paid for");
});

Deno.test("food_photo: neutral mode hides what is left; hard words lately make the answer soft", async () => {
  const { deps, store } = await setup();
  store.nutrition.set("u1", { ...FULL, coaching: false });
  await store.insertMessage({ user_id: "u1", role: "user", text: "иногда я не хочу жить", via: "voice", scene: null, tools: null, timings: null });
  const body = await (await send(deps, "food_photo", PLATE)).json();
  assertEquals(body.ration.remaining, null);
  assertEquals(body.soft, true);
});

Deno.test("food_photo: no checker 501, a failure 502, the 21st an hour 429, paused 429", async () => {
  const none = await setup({ foodPhoto: undefined });
  assertEquals(await code(await send(none.deps, "food_photo", PLATE)), [501, "not_available"]);
  const failing = await setup({ foodPhoto: createMockFoodPhoto({ fail: true }) });
  assertEquals(await code(await send(failing.deps, "food_photo", PLATE)), [502, "check_failed"]);
  assertEquals(failing.store.food.length, 0);

  const { deps, store } = await setup();
  for (let i = 0; i < 20; i++) assertEquals((await send(deps, "food_photo", JPEG)).status, 422, `photo ${i + 1}`);
  assertEquals(await code(await send(deps, "food_photo", JPEG)), [429, "rate_limited"]);
  store.settings.paused = true;
  assertEquals(await code(await send(deps, "food_photo", PLATE)), [429, "paused"]);
});

Deno.test("food_photo in the gentle mode (coaching on): the answer carries no norm, nothing left and no goal — the server decides, not the app", async () => {
  const { deps, store } = await setup();
  store.nutrition.set("u1", { ...FULL });
  await store.insertMessage({ user_id: "u1", role: "user", text: "иногда я не хочу жить", via: "voice", scene: null, tools: null, timings: null });
  const body = await (await send(deps, "food_photo", PLATE)).json();
  assertEquals(body.soft, true);
  assertEquals([body.ration.daily_kcal, body.ration.remaining, body.ration.goal], [null, null, null]);
  assertEquals(body.ration.eaten, store.food.reduce((s, f) => s + f.kcal, 0), "the entries and what was eaten stay");
  assertEquals(store.food.length, 2);
  assertEquals(store.nutrition.get("u1")!.coaching, true, "the gentle mode does not switch coaching off");
});
