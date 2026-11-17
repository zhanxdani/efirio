// app-actions of stage 3 (SPEC §9.5): script_request, script_revise, topics_request, telegram_send, location_save.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import { MemoryStore, RecordingTg } from "../_shared/testing.ts";
import { handleAppActions } from "./handler.ts";
import type { ActionDeps } from "./handler.ts";

const NOW = new Date("2026-11-17T06:00:00Z");
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);

async function setup() {
  const store = new MemoryStore();
  store.now = () => NOW;
  for (const [id, tg] of [["u1", 1], ["u2", 2]] as const) {
    await store.createProfile({
      id, telegram_id: tg, tg_username: null, first_name: null, display_name: null,
      is_owner: false, invited_by: null, invite_code: null, locale: "ru",
    });
  }
  const tg = new RecordingTg();
  const background: Promise<unknown>[] = [];
  const deps: ActionDeps = {
    store, authenticate: (req) => Promise.resolve(req.headers.get("authorization")?.slice(7) ?? null), now: () => NOW,
    writer: createMockWriter(), tg, background: (p) => void background.push(p),
  };
  const settle = async () => {
    while (background.length) await background.shift();
  };
  return { store, tg, deps, settle };
}

const call = (deps: ActionDeps, action: string, payload: unknown, who = "u1") =>
  handleAppActions(new Request("https://x/", {
    method: "POST", headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, body: JSON.stringify({ action, payload }),
  }), deps);

Deno.test("script_request starts a background job; the result is a script of the blogger", async () => {
  const { deps, store, settle } = await setup();
  const res = await call(deps, "script_request", { brief: "про утро" });
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.job.kind, "script");
  await settle();
  assertEquals(store.scripts.length, 1);
  assertEquals(store.scripts[0]!.user_id, "u1");
  assertEquals((await call(deps, "script_request", { brief: "x" })).status, 400); // too short
  assertEquals((await call(deps, "script_request", { brief: "про утро", model: "opus" })).status, 400); // unknown field
});

Deno.test("script_revise keeps up to five earlier versions and counts revisions (F-37); others' scripts are not found", async () => {
  const { deps, store, settle } = await setup();
  await call(deps, "script_request", { brief: "про утро" });
  await settle();
  const id = store.scripts[0]!.id;
  for (let i = 0; i < 7; i++) {
    assertEquals((await call(deps, "script_revise", { id, instruction: "сделай хук жёстче" })).status, 200);
    await settle();
  }
  const s = store.scripts[0]!;
  assertEquals(s.revision, 8);
  assertEquals(s.history.length, 5);
  assert(s.hook.startsWith("Стоп."));
  assertEquals((await call(deps, "script_revise", { id, instruction: "чужая правка" }, "u2")).status, 404);
});

Deno.test("the daily limit of script jobs answers 429 limit_scripts (F-57)", async () => {
  const { deps, store } = await setup();
  store.settings.daily_script_jobs = 2;
  assertEquals((await call(deps, "script_request", { brief: "раз два три" })).status, 200);
  assertEquals((await call(deps, "topics_request", {})).status, 200);
  const res = await call(deps, "script_request", { brief: "четыре пять" });
  assertEquals([res.status, (await res.json()).error.code], [429, "limit_scripts"]);
});

Deno.test("topics_request prepares today's topics once", async () => {
  const { deps, store, settle } = await setup();
  await call(deps, "topics_request", {});
  await settle();
  assertEquals(store.topics.length, 3);
  const again = await (await call(deps, "topics_request", {})).json();
  assertEquals(again.job, null);
  assertEquals(again.today.topics.length, 3);
});

Deno.test("telegram_send delivers the chosen scripts to the blogger's own chat", async () => {
  const { deps, tg, store, settle } = await setup();
  await call(deps, "topics_request", {});
  await settle();
  const res = await call(deps, "telegram_send", { kind: "scripts", ids: [store.scripts[1]!.id] });
  assertEquals((await res.json()).sent, 1);
  assertEquals(tg.sent.map((m) => m.chatId), [1]);
  // someone else's ids send nothing
  assertEquals((await call(deps, "telegram_send", { kind: "scripts", ids: [store.scripts[0]!.id] }, "u2")).status, 409);
});

Deno.test("location_save stores the frame (multipart) as <user>/<id>.jpg and returns signed URLs", async () => {
  const { deps, store } = await setup();
  const fd = new FormData();
  fd.set("action", "location_save");
  fd.set("name", "кухня у окна");
  fd.set("frame", new Blob([JPEG], { type: "image/jpeg" }), "f.jpg");
  const res = await handleAppActions(new Request("https://x/", { method: "POST", headers: { authorization: "Bearer u1" }, body: fd }), deps);
  assertEquals(res.status, 200);
  const body = await res.json();
  assertEquals(body.location.name, "кухня у окна");
  assert(String(body.location.photo_url).startsWith("https://signed.test/u1/"));
  assertEquals(store.locations[0]!.photo_path, `u1/${store.locations[0]!.id}.jpg`);

  const bad = new FormData();
  bad.set("action", "location_save");
  bad.set("name", "x");
  bad.set("frame", new Blob([new TextEncoder().encode("<svg/>")]), "f.svg");
  assertEquals((await handleAppActions(new Request("https://x/", { method: "POST", headers: { authorization: "Bearer u1" }, body: bad }), deps)).status, 400);
});
