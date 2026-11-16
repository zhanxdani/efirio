import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { runRationTool } from "./ration-tools.ts";
import type { RationToolCtx } from "./ration-tools.ts";
import type { RationView } from "./ration-service.ts";
import type { Allowance } from "./ration.ts";
import { executeTool } from "./tools.ts";
import type { ToolOutcome, ToolState } from "./tools.ts";
import { MemoryStore } from "./testing.ts";
import type { NutritionRow, Tone } from "./types.ts";

const NOW = new Date("2026-11-16T06:00:00Z"); // 12:00 in Bishkek
const FULL: NutritionRow = {
  sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 70, activity: "light", goal_weight_kg: null, goal_date: null,
  daily_kcal: 1800, coaching: true,
};

function setup(tone: Tone = "friendly", row: NutritionRow | null = FULL) {
  const store = new MemoryStore();
  store.now = () => NOW;
  if (row) store.nutrition.set("u1", { ...row });
  const ctx: RationToolCtx = { store, userId: "u1", timezone: "Asia/Bishkek", tone, now: NOW, source: "voice" };
  const state: ToolState = { sceneShown: null };
  const run = (name: string, input: unknown) => runRationTool(name, input, state, ctx);
  return { store, ctx, state, run };
}

const scene = (o: ToolOutcome) => {
  const ev = o.events.find((e) => e.type === "scene");
  return ev ? (ev.data as { scene: string; data: { ration: RationView; allowance?: Allowance } }) : null;
};

Deno.test("calc_allowance: the remainder comes from the server, the scene gets the count (F-29)", async () => {
  const { run } = setup();
  await run("log_food", { items: [{ name: "обед", kcal: 1775 }] });
  const out = await run("calc_allowance", { food: "чипсы", kcal_per_unit: 10, unit: "piece" });
  assertEquals(out.isError, false);
  assertStringIncludes(out.result, "Можно 2 шт");
  const s = scene(out)!;
  assertEquals(s.scene, "ration");
  assertEquals(s.data.allowance?.units, 2);
  assertEquals(s.data.allowance?.verdict, "yes");
  assertEquals(s.data.ration.remaining, 25);
});

Deno.test("calc_allowance: nothing left -> «нельзя» and a gentle swap; a strict character only shrinks the budget", async () => {
  const { run } = setup();
  await run("log_food", { items: [{ name: "ужин", kcal: 1900 }] });
  const out = await run("calc_allowance", { food: "чипсы", kcal_per_unit: 10, unit: "piece" });
  assertStringIncludes(out.result, "Нельзя");
  assertStringIncludes(out.result, "без упрёков");
  assertEquals(scene(out)!.data.allowance?.units, 0);
  const strict = setup("strict");
  const s = await strict.run("calc_allowance", { food: "чипсы", kcal_per_unit: 10, unit: "piece" });
  assertEquals(scene(s)!.data.allowance?.units, 9); // 5 % of 1800
});

Deno.test("calc_allowance without a profile or in neutral mode gives no numbers", async () => {
  const empty = setup("friendly", null);
  const a = await empty.run("calc_allowance", { food: "чипсы", kcal_per_unit: 10, unit: "piece" });
  assertStringIncludes(a.result, "не заполнен");
  assertEquals(scene(a)!.data.allowance, undefined);
  const neutral = setup("friendly", { ...FULL, coaching: false });
  const b = await neutral.run("calc_allowance", { food: "чипсы", kcal_per_unit: 10, unit: "piece" });
  assertStringIncludes(b.result, "Нейтральный учёт");
  assert(!/\d/.test(b.result), b.result);
  const view = scene(b)!.data.ration;
  assertEquals([view.daily_kcal, view.remaining, view.goal, scene(b)!.data.allowance], [null, null, null, undefined]);
});

Deno.test("calc_allowance validates its input before running (eager streaming may cut it)", async () => {
  const { run } = setup();
  for (const bad of [{}, { food: "чипсы" }, { food: "чипсы", kcal_per_unit: 10, unit: "pack" }, { food: "", kcal_per_unit: 10, unit: "piece" },
    { food: "чипсы", kcal_per_unit: -1, unit: "piece" }, { food: "чипсы", kcal_per_unit: 10, unit: "piece", x: 1 }]) {
    const out = await run("calc_allowance", bad);
    assertEquals([out.isError, out.events.length], [true, 0], JSON.stringify(bad));
  }
});

Deno.test("log_food, undo_food: entries of today, «убери последнее» removes only the last one (F-28)", async () => {
  const { run, store } = setup();
  const a = await run("log_food", { items: [{ name: "плов", kcal: 650, qty: 1, unit: "тарелка" }, { name: "чай", kcal: 20 }] });
  assertStringIncludes(a.result, "плов 650 ккал");
  assertStringIncludes(a.result, "Осталось 1130 ккал из 1800");
  assertEquals(store.food.map((f) => [f.day, f.source]), [["2026-11-16", "voice"], ["2026-11-16", "voice"]]);
  const u = await run("undo_food", {});
  assertStringIncludes(u.result, "Убрала: чай 20 ккал");
  assertEquals(scene(u)!.data.ration.entries.map((e) => e.name), ["плов"]);
  await run("undo_food", {});
  const none = await run("undo_food", {});
  assertStringIncludes(none.result, "убирать нечего");
  // invalid items are refused as a whole
  const bad = await run("log_food", { items: [{ name: "торт", kcal: 9000 }] });
  assertEquals(bad.isError, true);
  assertEquals((await run("log_food", { items: [] })).isError, true);
  assertEquals(store.food.filter((f) => !f.deleted_at).length, 0);
});

Deno.test("food from the camera turn is marked camera", async () => {
  const { ctx, state } = setup();
  await runRationTool("log_food", { items: [{ name: "яблоко", kcal: 80 }] }, state, { ...ctx, source: "camera" });
  assertEquals((ctx.store as MemoryStore).food[0]!.source, "camera");
});

Deno.test("update_nutrition_profile recomputes the norm and says when the date is unrealistic (§10.1)", async () => {
  const { run, store } = setup("friendly", null);
  const partial = await run("update_nutrition_profile", { sex: "female", weight_kg: 70 });
  assertStringIncludes(partial.result, "не хватает: год рождения, рост, активность");
  assertEquals(store.nutrition.get("u1")!.daily_kcal, null);
  const full = await run("update_nutrition_profile", { birth_year: 1996, height_cm: 165, activity: "light", goal_weight_kg: 62, goal_date: "2026-12-16" });
  assertStringIncludes(full.result, "Норма 1562 ккал");
  assertStringIncludes(full.result, "Срок нереалистичен");
  assertStringIncludes(full.result, "23 апреля 2027");
  assertEquals(store.nutrition.get("u1")!.daily_kcal, 1562);
  // the weight from the profile is also today's weight
  assertEquals(store.weights.map((w) => [w.day, w.kg]), [["2026-11-16", 70]]);
  assertEquals((await run("update_nutrition_profile", {})).isError, true);
  assertEquals((await run("update_nutrition_profile", { coaching: true })).isError, true); // the model cannot switch coaching back on
  assertEquals((await run("update_nutrition_profile", { height_cm: 20 })).isError, true);
  assertEquals((await run("update_nutrition_profile", { goal_date: "2026-01-01" })).isError, true);
});

Deno.test("an age under 18 switches coaching off and gives no norm (§10.3)", async () => {
  const { run, store } = setup();
  const out = await run("update_nutrition_profile", { birth_year: 2011 });
  assertStringIncludes(out.result, "младше 18");
  assertEquals([store.nutrition.get("u1")!.coaching, store.nutrition.get("u1")!.daily_kcal], [false, null]);
});

Deno.test("log_weight writes today's weight and moves the norm with it (F-30)", async () => {
  const { run, store } = setup();
  const out = await run("log_weight", { kg: 68.44 });
  assertStringIncludes(out.result, "68,4 кг");
  assertStringIncludes(out.result, "Норма");
  assertEquals(store.weights.at(-1), { user_id: "u1", day: "2026-11-16", kg: 68.4 });
  assertEquals(store.nutrition.get("u1")!.weight_kg, 68.4);
  const view = scene(out)!.data.ration;
  assertEquals([view.weight.last, view.weight.series.length], [68.4, 1]);
  assertEquals((await run("log_weight", { kg: 12 })).isError, true);
});

Deno.test("pause_coaching: neutral logging from now on; only the settings bring coaching back", async () => {
  const { run, store, state } = setup();
  const out = await run("pause_coaching", { reason: "pregnancy" });
  assertStringIncludes(out.result, "беременность");
  assertEquals(store.nutrition.get("u1")!.coaching, false);
  assertEquals(state.coachingPaused, "pregnancy");
  const g = await run("get_ration", {});
  assertStringIncludes(g.result, "Нейтральный учёт");
  assertEquals((await run("pause_coaching", { reason: "bored" })).isError, true);
});

Deno.test("one scene per turn: ration tools refresh the ration scene but never replace another one", async () => {
  const { ctx } = setup();
  const state: ToolState = { sceneShown: null };
  await executeTool("show_scene", { scene: "camera" }, state, ctx);
  const out = await executeTool("log_food", { items: [{ name: "яблоко", kcal: 80 }] }, state, ctx);
  assertEquals([out.isError, out.events.length], [false, 0]);
  const s2: ToolState = { sceneShown: null };
  const a = await executeTool("log_food", { items: [{ name: "яблоко", kcal: 80 }] }, s2, ctx);
  const b = await executeTool("calc_allowance", { food: "чипсы", kcal_per_unit: 10, unit: "piece" }, s2, ctx);
  assertEquals([a.events.length, b.events.length], [1, 1]);
  // show_scene(ration) opens with the data
  const s3: ToolState = { sceneShown: null };
  const shown = await executeTool("show_scene", { scene: "ration" }, s3, ctx);
  assertEquals(scene(shown)!.data.ration.eaten, 160);
});
