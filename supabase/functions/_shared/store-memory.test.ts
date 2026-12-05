// The memory side of the Store (smarter Efi, 05.12.2026), checked on MemoryStore. The Supabase side has the same
// contract; its SQL rules (RLS, one summary a day, 600 chars, 50 facts) are covered by pgTAP.
import { assertEquals } from "jsr:@std/assert@1";
import { MemoryStore } from "./testing.ts";

Deno.test("addMemoryFact: added, a repeat in another case is a duplicate, the 51st is full", async () => {
  const s = new MemoryStore();
  assertEquals(await s.addMemoryFact("u1", "не ест глютен"), "added");
  assertEquals(await s.addMemoryFact("u1", "  Не ест глютен "), "duplicate");
  for (let i = 2; i <= 50; i++) assertEquals(await s.addMemoryFact("u1", `факт ${i}`), "added");
  assertEquals(await s.addMemoryFact("u1", "ещё один"), "full");
  assertEquals((await s.memoryFacts("u1")).length, 50);
  assertEquals((await s.memoryFacts("u1"))[0]!.text, "не ест глютен");
  assertEquals(await s.addMemoryFact("u2", "не ест глютен"), "added", "another blogger's facts do not count");
});

Deno.test("deleteMemoryFact: own fact goes, someone else's stays", async () => {
  const s = new MemoryStore();
  await s.addMemoryFact("u1", "снимает по утрам");
  await s.addMemoryFact("u2", "любит кофе");
  const [mine] = await s.memoryFacts("u1");
  const [theirs] = await s.memoryFacts("u2");
  assertEquals(await s.deleteMemoryFact("u1", theirs!.id), false);
  assertEquals(await s.deleteMemoryFact("u1", mine!.id), true);
  assertEquals(await s.deleteMemoryFact("u1", mine!.id), false, "already gone");
  assertEquals(await s.memoryFacts("u1"), []);
  assertEquals((await s.memoryFacts("u2")).length, 1);
});

Deno.test("day summaries: one a day, newest first from sinceDay, limited; delete own only", async () => {
  const s = new MemoryStore();
  for (const day of ["2026-11-28", "2026-12-01", "2026-12-03", "2026-12-04"]) await s.saveDaySummary("u1", day, `день ${day}`);
  await s.saveDaySummary("u1", "2026-12-04", "второй раз");
  await s.saveDaySummary("u2", "2026-12-04", "чужой");
  assertEquals(await s.hasDaySummary("u1", "2026-12-04"), true);
  assertEquals(await s.hasDaySummary("u1", "2026-12-02"), false);
  const got = await s.daySummaries("u1", "2026-11-29", 2);
  assertEquals(got.map((d) => [d.day, d.text]), [["2026-12-04", "день 2026-12-04"], ["2026-12-03", "день 2026-12-03"]]);
  assertEquals((await s.daySummaries("u1", "2026-11-29", 7)).map((d) => d.day), ["2026-12-04", "2026-12-03", "2026-12-01"]);
  const [theirs] = await s.daySummaries("u2", "2026-11-01", 7);
  assertEquals(await s.deleteDaySummary("u1", theirs!.id), false);
  assertEquals(await s.deleteDaySummary("u1", got[0]!.id), true);
  assertEquals(await s.hasDaySummary("u1", "2026-12-04"), false);
});

Deno.test("messagesBetween: [from, to), oldest first, the last `limit`", async () => {
  const s = new MemoryStore();
  const at = (iso: string, text: string, user = "u1") => {
    s.now = () => new Date(iso);
    return s.insertMessage({ user_id: user, role: "user", text, via: "voice" });
  };
  await at("2026-12-03T17:59:59Z", "до начала");
  await at("2026-12-03T18:00:00Z", "первая");
  await at("2026-12-04T10:00:00Z", "вторая");
  await at("2026-12-04T10:00:00Z", "чужая", "u2");
  await at("2026-12-04T17:59:00Z", "третья");
  await at("2026-12-04T18:00:00Z", "после конца");
  const from = "2026-12-03T18:00:00Z", to = "2026-12-04T18:00:00Z";
  assertEquals((await s.messagesBetween("u1", from, to, 10)).map((m) => m.text), ["первая", "вторая", "третья"]);
  assertEquals((await s.messagesBetween("u1", from, to, 2)).map((m) => m.text), ["вторая", "третья"]);
});

Deno.test("summaryCandidates and announceRecipients: active bloggers only", async () => {
  const s = new MemoryStore();
  const add = async (id: string, tg: number) => {
    await s.createProfile({
      id, telegram_id: tg, tg_username: null, first_name: null, display_name: null, is_owner: false,
      invited_by: null, invite_code: null, locale: "ru",
    });
  };
  await add("a", 1);
  await add("b", 2);
  await add("c", 3);
  await add("d", 4);
  await s.patchProfile("a", { last_seen_at: "2026-12-04T12:00:00Z" });
  await s.patchProfile("b", { last_seen_at: "2026-12-01T12:00:00Z" });
  await s.patchProfile("c", { last_seen_at: "2026-12-04T12:00:00Z", status: "blocked" });
  await s.patchProfile("d", { last_seen_at: "2026-12-04T12:00:00Z", bot_blocked: true });
  assertEquals(await s.summaryCandidates("2026-12-03T00:00:00Z"), [
    { id: "a", timezone: "Asia/Bishkek" },
    { id: "d", timezone: "Asia/Bishkek" },
  ]);
  assertEquals(await s.announceRecipients(), [{ id: "a", telegram_id: 1 }, { id: "b", telegram_id: 2 }]);
});
