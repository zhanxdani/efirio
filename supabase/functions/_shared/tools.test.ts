import { assertEquals } from "jsr:@std/assert@1";
import { runTool, TOOL_DEFS, validateShowScene } from "./tools.ts";
import { SCENES } from "./scenes.ts";

Deno.test("show_scene schema lists every scene and streams eagerly", () => {
  const t = TOOL_DEFS.find((d) => d.name === "show_scene")!;
  assertEquals(t.eager_input_streaming, true);
  assertEquals(t.input_schema.additionalProperties, false);
  assertEquals((t.input_schema.properties.scene as { enum: string[] }).enum, [...SCENES]);
});

Deno.test("validateShowScene accepts a known scene only, with no extra fields", () => {
  assertEquals(validateShowScene({ scene: "ration" }), { ok: true, scene: "ration" });
  assertEquals(validateShowScene({ scene: "nope" }).ok, false);
  assertEquals(validateShowScene({ scene: "ration", extra: 1 }).ok, false);
  assertEquals(validateShowScene({}).ok, false);
  assertEquals(validateShowScene(null).ok, false);
  assertEquals(validateShowScene("ration").ok, false);
  assertEquals(validateShowScene({ scene: "ra" }).ok, false); // a truncated eager input must not pass
});

Deno.test("runTool opens one scene per turn", () => {
  const state = { sceneShown: null };
  const first = runTool("show_scene", { scene: "ration" }, state);
  assertEquals(first.isError, false);
  assertEquals(first.events, [{ type: "scene", data: { scene: "ration", data: {} } }]);
  const second = runTool("show_scene", { scene: "today" }, state);
  assertEquals(second.isError, true);
  assertEquals(second.events, []);
});

Deno.test("invalid input and unknown tools are errors, not events", () => {
  const state = { sceneShown: null };
  const bad = runTool("show_scene", { scene: 5 }, state);
  assertEquals(bad.isError, true);
  assertEquals(bad.events, []);
  assertEquals(state.sceneShown, null);
  assertEquals(runTool("rm_rf", {}, state).isError, true);
});
