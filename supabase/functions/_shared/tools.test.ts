import { assertEquals } from "jsr:@std/assert@1";
import { runTool, TOOL_DEFS, validateShowScene, validateTagObject } from "./tools.ts";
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

Deno.test("tag_object: label 1..40 chars, no percentages, only with the camera on, at most 3 per turn (F-25)", () => {
  assertEquals(validateTagObject({ label: "  пачка   чипсов " }), { ok: true, label: "пачка чипсов" });
  assertEquals(validateTagObject({ label: "чипсик 98%" }), { ok: true, label: "чипсик" });
  assertEquals(validateTagObject({ label: "" }).ok, false);
  assertEquals(validateTagObject({ label: "я".repeat(41) }).ok, false);
  assertEquals(validateTagObject({ label: "x", extra: 1 }).ok, false);
  assertEquals(validateTagObject({ label: 5 }).ok, false);

  const off = runTool("tag_object", { label: "кружка" }, { sceneShown: null, cameraOn: false });
  assertEquals([off.isError, off.events.length], [true, 0]);
  const state = { sceneShown: null, cameraOn: true };
  const on = runTool("tag_object", { label: "кружка" }, state);
  assertEquals(on.events, [{ type: "tag", data: { label: "кружка" } }]);
  runTool("tag_object", { label: "телефон" }, state);
  runTool("tag_object", { label: "ключи" }, state);
  assertEquals(runTool("tag_object", { label: "четвёртое" }, state).isError, true);
  assertEquals(TOOL_DEFS.slice(0, 2).map((t) => t.name), ["show_scene", "tag_object"]);
});
