// app-actions research_run (SPEC §9.5, stage 4): the first run, then manual ones; one at a time.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import { createMockAnalyzer, createMockCollector, createMockTranscriber, MOCK_ACCOUNTS } from "../_shared/research.ts";
import { stepRun } from "../_shared/research-service.ts";
import { MemoryStore, RecordingTg } from "../_shared/testing.ts";
import { handleAppActions } from "./handler.ts";
import type { ActionDeps } from "./handler.ts";

let now = new Date("2026-11-17T06:00:00Z");

async function setup() {
  now = new Date("2026-11-17T06:00:00Z");
  const store = new MemoryStore();
  store.now = () => now;
  for (const [id, tg] of [["u1", 1], ["u2", 2]] as const) {
    await store.createProfile({
      id, telegram_id: tg, tg_username: null, first_name: null, display_name: null,
      is_owner: false, invited_by: null, invite_code: null, locale: "ru",
    });
  }
  const background: Promise<unknown>[] = [];
  const deps: ActionDeps = {
    store, authenticate: (req) => Promise.resolve(req.headers.get("authorization")?.slice(7) ?? null), now: () => now,
    writer: createMockWriter(), tg: new RecordingTg(), background: (p) => void background.push(p),
    research: { collector: createMockCollector(() => now), transcriber: createMockTranscriber(), analyzer: createMockAnalyzer(), ownerIds: [] },
  };
  const settle = async () => {
    while (background.length) await background.shift();
  };
  return { store, deps, settle };
}

const call = (deps: ActionDeps, payload: unknown, who = "u1") =>
  handleAppActions(new Request("https://x/", {
    method: "POST", headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, body: JSON.stringify({ action: "research_run", payload }),
  }), deps);

Deno.test("research_run: no competitors → 409; then the first run starts and shows in the scene data", async () => {
  const { store, deps, settle } = await setup();
  let r = await call(deps, {});
  assertEquals([r.status, (await r.json()).error.code], [409, "no_competitors"]);
  for (const a of MOCK_ACCOUNTS) await store.addCompetitor("u1", a);
  assertEquals((await call(deps, { kind: "nightly" })).status, 400); // the kind is the server's choice
  r = await call(deps, {});
  assertEquals(r.status, 200);
  const body = await r.json();
  assertEquals(body.run.kind, "first");
  assertEquals(body.research.competitors.length, 3);
  await settle();
  r = await call(deps, {});
  assertEquals([r.status, (await r.json()).error.code], [409, "running"]);
  // another blogger's run is separate
  await store.addCompetitor("u2", MOCK_ACCOUNTS[0]!);
  assertEquals((await call(deps, {}, "u2")).status, 200);
});

Deno.test("research_run after a finished run is manual, once a day (F-45a); at the spending cap it is refused (F-58)", async () => {
  const { store, deps, settle } = await setup();
  for (const a of MOCK_ACCOUNTS) await store.addCompetitor("u1", a);
  const first = await (await call(deps, {})).json();
  await settle();
  const rdeps = { ...deps.research!, store, writer: deps.writer, tg: deps.tg, now: deps.now, background: deps.background };
  for (let i = 0; i < 6; i++) {
    now = new Date(now.getTime() + 60_000);
    await stepRun(rdeps, first.run.id);
    await settle();
  }
  assertEquals(store.runs[0]!.state, "done");
  const same = await call(deps, {});
  assertEquals(same.status, 429);
  assertEquals((await same.json()).error.code, "daily_limit");
  now = new Date(now.getTime() + 86_400_000); // the next day
  const second = await (await call(deps, {})).json();
  assertEquals(second.run.kind, "manual");
  await settle();
  store.runs[1]!.state = "done";
  now = new Date(now.getTime() + 86_400_000);
  store.settings.monthly_cap_usd = 0;
  const r = await call(deps, {});
  assertEquals(r.status, 429);
  assert(["cap_reached", "paused"].includes((await r.json()).error.code));
});
