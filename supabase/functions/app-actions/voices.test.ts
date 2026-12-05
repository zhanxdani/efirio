// app-actions voices and voice_preview (pocket Efi §12, settings): the list of voices the owner picked and a short
// line in the chosen voice. Only queued here; the tts function speaks it and records the spend, as for answers.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { createMockWriter } from "../_shared/content.ts";
import { MemoryStore, RecordingTg } from "../_shared/testing.ts";
import { previewLine, VOICE_PREVIEWS_PER_HOUR, voiceOptions } from "../_shared/voices.ts";
import { handleAppActions } from "./handler.ts";
import type { ActionDeps } from "./handler.ts";

const NOW = new Date("2026-12-05T06:00:00Z");

async function setup() {
  const store = new MemoryStore();
  store.now = () => NOW;
  const p = await store.createProfile({
    id: "u1", telegram_id: 1, tg_username: null, first_name: "А", display_name: "А",
    is_owner: false, invited_by: null, invite_code: null, locale: "ru",
  });
  p.assistant_name = "Эфи";
  const deps: ActionDeps = {
    store,
    authenticate: (req) => Promise.resolve(req.headers.get("authorization") === "Bearer u1" ? "u1" : null),
    now: () => NOW,
    writer: createMockWriter(),
    tg: new RecordingTg(),
    background: () => {},
  };
  return { store, deps };
}

const act = (deps: ActionDeps, action: string, payload: Record<string, unknown> = {}) =>
  handleAppActions(new Request("https://x/", {
    method: "POST", headers: { authorization: "Bearer u1", "content-type": "application/json" }, body: JSON.stringify({ action, payload }),
  }), deps);

const code = async (r: Response) => [r.status, ((await r.json()) as { error?: { code: string } }).error?.code];

Deno.test("voices lists only the voices the owner picked, by key", async () => {
  const { deps, store } = await setup();
  const res = await act(deps, "voices");
  assertEquals(res.status, 200);
  assertEquals((await res.json()).voices, [{ key: "v1", label: "Голос 1" }, { key: "v2", label: "Голос 2" }]);
  assertEquals(voiceOptions(store.settings).map((v) => v.key), ["v1", "v2"]);
});

Deno.test("voice_preview queues a line with the assistant's name in that voice and answers its id", async () => {
  const { deps, store } = await setup();
  const res = await act(deps, "voice_preview", { voice_key: "v2" });
  assertEquals(res.status, 200);
  const { tts_id } = await res.json();
  assertEquals(store.tts.map((t) => [t.id, t.voice_key, t.text]), [[tts_id, "v2", "Привет, я Эфи. Так звучит мой голос."]]);
  assertEquals(previewLine("Луна"), "Привет, я Луна. Так звучит мой голос.");
  assertEquals(store.usage.length, 0, "the tts function records the spend when it speaks");
});

Deno.test("voice_preview refuses a voice not on the list or extra fields", async () => {
  const { deps, store } = await setup();
  assertEquals(await code(await act(deps, "voice_preview", { voice_key: "v9" })), [400, "invalid"]);
  assertEquals(await code(await act(deps, "voice_preview", { voice_key: "v3" })), [400, "invalid"], "v3 has no voice yet");
  assertEquals(await code(await act(deps, "voice_preview", { voice_key: "v1", text: "скажи что-нибудь" })), [400, "invalid"]);
  assertEquals(await code(await act(deps, "voices", { x: 1 })), [400, "invalid"]);
  assertEquals(store.tts.length, 0);
});

Deno.test("the 11th preview within an hour is rate_limited", async () => {
  const { deps } = await setup();
  assertEquals(VOICE_PREVIEWS_PER_HOUR, 10);
  for (let i = 0; i < 10; i++) assertEquals((await act(deps, "voice_preview", { voice_key: "v1" })).status, 200, `preview ${i + 1}`);
  assertEquals(await code(await act(deps, "voice_preview", { voice_key: "v1" })), [429, "rate_limited"]);
});

Deno.test("voice_preview stops with the voice limit code: today's voice is spent, paused", async () => {
  const { deps, store } = await setup();
  await store.addUsage({ user_id: "u1", kind: "stt", units: { seconds: store.settings.daily_voice_seconds }, cost_usd: 0 });
  assertEquals(await code(await act(deps, "voice_preview", { voice_key: "v1" })), [429, "limit_voice"]);
  const other = await setup();
  other.store.settings.paused = true;
  assertEquals(await code(await act(other.deps, "voice_preview", { voice_key: "v1" })), [429, "paused"]);
  assert(store.tts.length === 0 && other.store.tts.length === 0);
});
