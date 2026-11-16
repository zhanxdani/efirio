// SPEC §15 stage 2: unit tests of §10.1 (norm) and §10.2 («сколько можно»), with the floors and an unrealistic date.
import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@1";
import { addDays, allowance, bmr, computeNorm, daysBetween, localDay } from "./ration.ts";
import type { NormResult, NutritionFields } from "./ration.ts";

const TODAY = "2026-11-16";
const her: NutritionFields = {
  sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 70, activity: "light", goal_weight_kg: null, goal_date: null,
};
type Ok = Extract<NormResult, { ok: true }>;
const ok = (r: NormResult): Ok => {
  assert(r.ok, JSON.stringify(r));
  return r as Ok;
};

Deno.test("§10.1 Mifflin–St Jeor: +5 for men, −161 for women", () => {
  assertEquals(bmr("male", 80, 180, 30), 800 + 1125 - 150 + 5);
  assertEquals(bmr("female", 70, 165, 30), 700 + 1031.25 - 150 - 161);
});

Deno.test("§10.1 expenditure = BMR × activity (1.2 / 1.375 / 1.55 / 1.725); no goal keeps it", () => {
  const base = 700 + 1031.25 - 150 - 161; // 1420.25, age 30 in 2026
  for (const [activity, f] of [["low", 1.2], ["light", 1.375], ["medium", 1.55], ["high", 1.725]] as const) {
    const n = ok(computeNorm({ ...her, activity }, TODAY));
    assertEquals(n.daily_kcal, Math.round(base * f));
    assertEquals([n.target, n.change_per_day, n.unrealistic], ["keep", 0, false]);
  }
});

Deno.test("§10.1 a reachable goal: deficit = (weight − goal) · 7700 / days", () => {
  // 8 kg by 1 June 2027: 197 days -> 312.7 kcal/day, under 20 % of 1953
  const n = ok(computeNorm({ ...her, goal_weight_kg: 62, goal_date: "2027-06-01" }, TODAY));
  assertEquals(daysBetween(TODAY, "2027-06-01"), 197);
  assertEquals(n.target, "lose");
  assertEquals(n.daily_kcal, Math.round(1420.25 * 1.375 - (8 * 7700) / 197)); // 1640
  assertEquals(n.daily_kcal, 1640);
  assertEquals([n.unrealistic, n.realistic_date, n.at_floor], [false, null, false]);
});

Deno.test("§10.1 an unrealistic date: the deficit stops at 20 %, the norm stays on the border, a realistic date is named", () => {
  // 8 kg in 30 days would need 2053 kcal/day; 20 % of 1952.8 is 390.6
  const n = ok(computeNorm({ ...her, goal_weight_kg: 62, goal_date: "2026-12-16" }, TODAY));
  assertEquals(n.daily_kcal, 1562);
  assertEquals(n.wanted_per_day, 2053);
  assert(n.unrealistic);
  // 61 600 kcal at 390.8 kcal/day = 158 days
  assertEquals(n.realistic_date, "2027-04-23");
  assertEquals(n.realistic_date, addDays(TODAY, 158));
});

Deno.test("§10.1 the 700 kcal cap wins over 20 % for a large expenditure", () => {
  // man, 36, 190 cm, 120 kg, high: expenditure 3816.6, 20 % = 763 -> capped at 700
  const n = ok(computeNorm({ sex: "male", birth_year: 1990, height_cm: 190, weight_kg: 120, activity: "high", goal_weight_kg: 100, goal_date: "2027-03-01" }, TODAY));
  assertEquals(n.tdee, 3817);
  assertEquals(n.change_per_day, 700);
  assertEquals(n.daily_kcal, 3117);
  assert(n.unrealistic);
});

Deno.test("§10.1 lower bounds: never below 1200 kcal (women) and 1500 kcal (men)", () => {
  // woman, 60, 150 cm, 50 kg, low: expenditure 1171.8 < 1200
  const small: NutritionFields = { sex: "female", birth_year: 1966, height_cm: 150, weight_kg: 50, activity: "low", goal_weight_kg: null, goal_date: null };
  const keep = ok(computeNorm(small, TODAY));
  assertEquals(keep.daily_kcal, 1200);
  assert(keep.at_floor);
  // with a weight-loss goal the norm still does not go under the floor, and no date can be promised
  const lose = ok(computeNorm({ ...small, goal_weight_kg: 45, goal_date: "2027-06-01" }, TODAY));
  assertEquals(lose.daily_kcal, 1200);
  assert(lose.unrealistic && lose.at_floor);
  assertEquals(lose.realistic_date, null);
  // man, 70, 160 cm, 55 kg, low: expenditure 1446 < 1500
  const man = ok(computeNorm({ sex: "male", birth_year: 1956, height_cm: 160, weight_kg: 55, activity: "low", goal_weight_kg: 50, goal_date: "2027-01-01" }, TODAY));
  assertEquals(man.daily_kcal, 1500);
  // a deficit that would cross the floor stops at the floor
  const tight = ok(computeNorm({ sex: "female", birth_year: 1996, height_cm: 158, weight_kg: 52, activity: "low", goal_weight_kg: 48, goal_date: "2026-12-30" }, TODAY));
  assertEquals(tight.daily_kcal, 1200);
  assert(tight.at_floor && tight.unrealistic);
});

Deno.test("§10.1 a goal date in the past or today is unrealistic, never an infinite deficit", () => {
  const n = ok(computeNorm({ ...her, goal_weight_kg: 62, goal_date: TODAY }, TODAY));
  assertEquals(n.daily_kcal, 1562);
  assert(n.unrealistic);
  assertEquals(n.wanted_per_day, null);
});

Deno.test("§10.1 a goal weight without a date: no deficit until the date is named", () => {
  const n = ok(computeNorm({ ...her, goal_weight_kg: 62 }, TODAY));
  assertEquals([n.daily_kcal, n.needs_date, n.unrealistic], [1953, true, false]);
});

Deno.test("§10.1 gaining weight: a surplus of at most 300 kcal a day", () => {
  const slow = ok(computeNorm({ ...her, weight_kg: 50, goal_weight_kg: 52, goal_date: "2027-11-16" }, TODAY));
  assertEquals(slow.target, "gain");
  assertEquals(slow.change_per_day, Math.round((2 * 7700) / 365)); // 42
  const fast = ok(computeNorm({ ...her, weight_kg: 50, goal_weight_kg: 56, goal_date: "2026-12-16" }, TODAY));
  assertEquals(fast.change_per_day, 300);
  assertEquals(fast.daily_kcal, Math.round(bmr("female", 50, 165, 30) * 1.375 + 300));
  assert(fast.unrealistic);
  assertEquals(fast.realistic_date, addDays(TODAY, Math.ceil((6 * 7700) / 300)));
});

Deno.test("§10.1 an incomplete profile gives no numbers; an age under 18 gives no norm", () => {
  const n = computeNorm({ ...her, height_cm: null, activity: null }, TODAY);
  assertEquals(n, { ok: false, reason: "incomplete", missing: ["height_cm", "activity"] });
  assertEquals(computeNorm({ ...her, birth_year: 2010 }, TODAY), { ok: false, reason: "minor" });
  assert(computeNorm({ ...her, birth_year: 2008 }, TODAY).ok); // 18 in 2026
});

Deno.test("localDay follows the blogger's timezone (same as SQL user_day)", () => {
  const late = new Date("2026-11-16T19:30:00Z"); // 01:30 on the 17th in Bishkek (UTC+6)
  assertEquals(localDay(late, "Asia/Bishkek"), "2026-11-17");
  assertEquals(localDay(late, "Europe/London"), "2026-11-16");
});

// --- §10.2 ------------------------------------------------------------------------------------------

const base = { food: "чипсы", unit: "piece" as const, kcal_per_unit: 10, daily_kcal: 1800 };

Deno.test("§10.2 the reference case: 25 kcal left, chips at 10 kcal -> «Можно 2»", () => {
  const a = allowance({ ...base, eaten: 1775, tone: "friendly" });
  assertEquals([a.remaining, a.budget, a.units, a.verdict], [25, 25, 2, "yes"]);
});

Deno.test("§10.2 the snack budget is the smaller of the remainder and 5 / 8 / 10 % of the norm by character", () => {
  assertEquals(allowance({ ...base, eaten: 0, tone: "strict" }).budget, 90);
  assertEquals(allowance({ ...base, eaten: 0, tone: "strict" }).units, 9);
  assertEquals(allowance({ ...base, eaten: 0, tone: "sarcastic" }).units, 14); // 144 / 10
  assertEquals(allowance({ ...base, eaten: 0, tone: "friendly" }).units, 18); // 180 / 10
  assertEquals(allowance({ ...base, eaten: 1700, tone: "friendly" }).budget, 100); // remainder 100 < 180
});

Deno.test("§10.2 nothing left or over the norm: «нельзя», never a negative count", () => {
  for (const eaten of [1800, 2300]) {
    const a = allowance({ ...base, eaten, tone: "friendly" });
    assertEquals([a.units, a.budget, a.verdict], [0, 0, "no"]);
  }
  // something left, but one unit is bigger than the budget
  const big = allowance({ ...base, kcal_per_unit: 250, eaten: 1700, tone: "friendly" });
  assertEquals([big.units, big.verdict], [0, "no"]);
});

Deno.test("§10.2 kcal per unit is clamped to 1–2000 on the server", () => {
  assertEquals(allowance({ ...base, kcal_per_unit: 0.01, eaten: 1795, tone: "friendly" }).kcal_per_unit, 1);
  assertEquals(allowance({ ...base, kcal_per_unit: 0.01, eaten: 1795, tone: "friendly" }).units, 5);
  assertEquals(allowance({ ...base, kcal_per_unit: 99999, eaten: 0, tone: "friendly" }).kcal_per_unit, 2000);
  assertEquals(allowance({ ...base, kcal_per_unit: Number.POSITIVE_INFINITY, eaten: 0, tone: "friendly" }).kcal_per_unit, 2000);
});

Deno.test("§10.2 grams are counted per 100 g and rounded down to 5 g", () => {
  // budget 180, chips 540 kcal / 100 g -> 33.3 g -> 30 g
  const a = allowance({ ...base, unit: "gram", kcal_per_unit: 540, eaten: 0, tone: "friendly" });
  assertEquals(a.units, 30);
  assertAlmostEquals(a.units * 5.4, 162, 0.001);
  assert(a.units * 5.4 <= a.budget);
});
