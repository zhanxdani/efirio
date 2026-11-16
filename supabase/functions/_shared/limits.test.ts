import { assertEquals } from "jsr:@std/assert@1";
import { checkLimits, nextMonthStart, voiceSecondsLeft } from "./limits.ts";
import { MemoryStore } from "./testing.ts";

const profile = { id: "u1", timezone: "Asia/Bishkek" };

Deno.test("nextMonthStart rolls over the year", () => {
  assertEquals(nextMonthStart(new Date("2026-11-13T10:00:00Z")), "2026-12-01");
  assertEquals(nextMonthStart(new Date("2026-12-31T23:59:00Z")), "2027-01-01");
});

Deno.test("under all limits: ok", async () => {
  assertEquals(await checkLimits(new MemoryStore(), profile, "text"), { ok: true });
});

Deno.test("monthly_cap_usd = 0 closes everything: cap_reached with the reset date", async () => {
  const store = new MemoryStore();
  store.settings.monthly_cap_usd = 0;
  assertEquals(await checkLimits(store, profile, "text", new Date("2026-11-13T00:00:00Z")), {
    ok: false, code: "cap_reached", until: "2026-12-01",
  });
});

Deno.test("spend at the cap stops paid calls; below it they run", async () => {
  const store = new MemoryStore();
  store.settings.monthly_cap_usd = 1;
  await store.addUsage({ user_id: "u1", kind: "llm_live", units: {}, cost_usd: 0.99 });
  assertEquals((await checkLimits(store, profile, "text")).ok, true);
  await store.addUsage({ user_id: "u2", kind: "tts", units: {}, cost_usd: 0.01 });
  assertEquals((await checkLimits(store, profile, "text")).ok, false);
});

Deno.test("paused wins over everything", async () => {
  const store = new MemoryStore();
  store.settings.paused = true;
  store.settings.monthly_cap_usd = 0;
  const r = await checkLimits(store, profile, "text");
  assertEquals(r.ok === false && r.code, "paused");
});

Deno.test("daily text limit", async () => {
  const store = new MemoryStore();
  store.settings.daily_text_messages = 2;
  await store.insertMessage({ user_id: "u1", role: "user", text: "a", via: "text" });
  await store.insertMessage({ user_id: "u1", role: "assistant", text: "b", via: "text" });
  assertEquals((await checkLimits(store, profile, "text")).ok, true);
  await store.insertMessage({ user_id: "u1", role: "user", text: "c", via: "text" });
  const r = await checkLimits(store, profile, "text");
  assertEquals(r.ok === false && r.code, "limit_text");
  // another user is unaffected
  assertEquals((await checkLimits(store, { id: "u2", timezone: "Asia/Bishkek" }, "text")).ok, true);
});

Deno.test("daily voice limit counts speech seconds plus tts chars / 15", async () => {
  const store = new MemoryStore();
  store.settings.daily_voice_seconds = 100;
  await store.addUsage({ user_id: "u1", kind: "stt", units: { seconds: 40 }, cost_usd: 0.004 });
  await store.addUsage({ user_id: "u1", kind: "tts", units: { chars: 600 }, cost_usd: 0.02 }); // 40 s
  assertEquals((await checkLimits(store, profile, "voice")).ok, true);
  assertEquals(await voiceSecondsLeft(store, "u1"), 20);
  await store.addUsage({ user_id: "u1", kind: "stt", units: { seconds: 25 }, cost_usd: 0.003 });
  const r = await checkLimits(store, profile, "voice");
  assertEquals(r.ok === false && r.code, "limit_voice");
  assertEquals(await voiceSecondsLeft(store, "u1"), 0);
});

Deno.test("kind paid checks only the pause and the cap, not the user's own limits", async () => {
  const store = new MemoryStore();
  store.settings.daily_voice_seconds = 0;
  store.settings.daily_text_messages = 0;
  const p = { id: "u", timezone: "Asia/Bishkek" };
  assertEquals((await checkLimits(store, p, "paid")).ok, true);
  store.settings.paused = true;
  assertEquals(await checkLimits(store, p, "paid"), { ok: false, code: "paused" });
});
