import { createMockWriter } from "../_shared/content.ts";
// app-actions, stage 2 (SPEC §9.5): nutrition_save (the norm is computed here, never on the client), food_add, weight_add.
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { handleAppActions } from "./handler.ts";
import type { ActionDeps } from "./handler.ts";
import type { RationView } from "../_shared/ration-service.ts";
import { FakeAuth, MemoryStore, RecordingTg } from "../_shared/testing.ts";

const NOW = new Date("2026-11-16T06:00:00Z");

async function setup() {
  const store = new MemoryStore();
  store.now = () => NOW;
  await store.createProfile({
    id: "u1", telegram_id: 1, tg_username: null, first_name: "А", display_name: "А",
    is_owner: false, invited_by: null, invite_code: null, locale: "ru",
  });
  const deps: ActionDeps = {
    store,
    authenticate: (req) => Promise.resolve(req.headers.get("authorization") === "Bearer good" ? "u1" : null),
    now: () => NOW,
    writer: createMockWriter(),
    tg: new RecordingTg(),
    background: () => {},
  };
  return { store, deps };
}

function call(deps: ActionDeps, action: string, payload: unknown, auth = "Bearer good") {
  return handleAppActions(
    new Request("https://x/app-actions", {
      method: "POST",
      headers: { authorization: auth, "content-type": "application/json" },
      body: JSON.stringify({ action, payload }),
    }),
    deps,
  );
}

type Body = { ration: RationView; norm?: { daily_kcal: number; unrealistic: boolean; realistic_date: string | null } | null; minor?: boolean; error?: { code: string } };
const body = async (r: Response) => (await r.json()) as Body;

Deno.test("401 without a JWT, 403 for blocked users, 405 for GET, unknown and later actions are refused", async () => {
  const { deps, store } = await setup();
  assertEquals((await call(deps, "food_add", {}, "Bearer bad")).status, 401);
  assertEquals((await handleAppActions(new Request("https://x/", { method: "GET" }), deps)).status, 405);
  assertEquals((await call(deps, "rm_rf", {})).status, 400);
  const later = await call(deps, "onboarding_save", {});
  assertEquals([later.status, (await body(later)).error?.code], [501, "not_available"]);
  store.profiles[0]!.status = "blocked";
  assertEquals((await call(deps, "food_add", { name: "x", kcal: 1 })).status, 403);
});

Deno.test("nutrition_save: the server computes the norm; a client cannot send it", async () => {
  const { deps, store } = await setup();
  const r = await call(deps, "nutrition_save", {
    sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 70, activity: "light", goal_weight_kg: 62, goal_date: "2026-12-16",
  });
  assertEquals(r.status, 200);
  const b = await body(r);
  assertEquals(b.norm?.daily_kcal, 1562);
  assertEquals([b.norm?.unrealistic, b.norm?.realistic_date], [true, "2027-04-23"]);
  assertEquals([b.ration.daily_kcal, b.ration.complete, b.ration.remaining], [1562, true, 1562]);
  assertEquals(store.nutrition.get("u1")!.daily_kcal, 1562);
  const forged = await call(deps, "nutrition_save", { daily_kcal: 900 });
  assertEquals(forged.status, 400);
  assertEquals(store.nutrition.get("u1")!.daily_kcal, 1562);
  assertEquals((await call(deps, "nutrition_save", { height_cm: "high" })).status, 400);
  assertEquals((await call(deps, "nutrition_save", {})).status, 400);
});

Deno.test("nutrition_save: coaching comes back only from the settings, never for an age under 18 (§10.3)", async () => {
  const { deps, store } = await setup();
  await call(deps, "nutrition_save", { sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 70, activity: "light" });
  store.nutrition.get("u1")!.coaching = false;
  const back = await body(await call(deps, "nutrition_save", { coaching: true }));
  assertEquals([back.ration.coaching, back.ration.daily_kcal], [true, 1953]);
  const minor = await body(await call(deps, "nutrition_save", { birth_year: 2011, coaching: true }));
  assertEquals([minor.minor, minor.ration.coaching, minor.ration.daily_kcal, minor.norm], [true, false, null, null]);
  assertEquals((await call(deps, "nutrition_save", { coaching: "yes" })).status, 400);
});

Deno.test("food_add: a manual entry, and «поправить» replaces an own entry only", async () => {
  const { deps, store } = await setup();
  const a = await body(await call(deps, "food_add", { name: "  овсянка  ", kcal: 320 }));
  assertEquals(a.ration.entries.map((e) => [e.name, e.kcal]), [["овсянка", 320]]);
  assertEquals(store.food[0]!.source, "manual");
  const id = a.ration.entries[0]!.id;
  const b = await body(await call(deps, "food_add", { name: "овсянка с бананом", kcal: 410, replace_id: id }));
  assertEquals(b.ration.entries.map((e) => [e.name, e.kcal]), [["овсянка с бананом", 410]]);
  assertEquals(b.ration.eaten, 410);
  assertEquals((await call(deps, "food_add", { name: "x", kcal: 10, replace_id: 9999 })).status, 404);
  assertEquals((await call(deps, "food_add", { name: "x", kcal: 9000 })).status, 400);
  assertEquals((await call(deps, "food_add", { name: "", kcal: 10 })).status, 400);
  const bad = await call(deps, "food_add", { name: "x", kcal: 10, source: "voice" });
  assertStringIncludes((await body(bad)).error!.code, "invalid");
});

Deno.test("weight_add: today's weight, the profile weight and the norm follow", async () => {
  const { deps, store } = await setup();
  await call(deps, "nutrition_save", { sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 70, activity: "light" });
  const b = await body(await call(deps, "weight_add", { kg: 68.4 }));
  assertEquals([b.ration.weight.last, b.ration.weight.last_day], [68.4, "2026-11-16"]);
  assertEquals(store.nutrition.get("u1")!.daily_kcal, Math.round((684 + 1031.25 - 150 - 161) * 1.375));
  assertEquals((await call(deps, "weight_add", { kg: 5 })).status, 400);
  assertEquals((await call(deps, "weight_add", { kg: 68, day: "2026-01-01" })).status, 400);
});

Deno.test("account_delete (F-52, N-8): only with {confirm: true}; the profile, its rows and its applications go, the spend stays", async () => {
  const { deps, store } = await setup();
  assertEquals((await call(deps, "account_delete", { confirm: true })).status, 501); // no auth configured
  const auth = new FakeAuth(store);
  auth.users.set(1, "u1");
  deps.auth = auth;
  await call(deps, "food_add", { name: "плов", kcal: 600 });
  await store.addUsage({ user_id: "u1", kind: "stt", units: { seconds: 5 }, cost_usd: 0.001 });
  await store.createRequest({ telegram_id: 1, tg_username: null, first_name: "А" });
  assertEquals((await call(deps, "account_delete", {})).status, 400);
  assertEquals((await call(deps, "account_delete", { confirm: true, also: 1 })).status, 400);
  assertEquals(store.profiles.length, 1, "nothing is deleted without the flag");

  const r = await call(deps, "account_delete", { confirm: true });
  assertEquals(r.status, 200);
  assertEquals(await r.json(), { deleted: true });
  assertEquals(auth.deleted, ["u1"]);
  assertEquals(store.profiles.length, 0);
  assertEquals(store.food.length, 0);
  assertEquals(store.requests.length, 0);
  assertEquals(store.usage.every((u) => u.user_id === null), true);
  assertEquals((await call(deps, "food_add", { name: "x", kcal: 1 })).status, 403, "the deleted user is out");
});
