// Model tools (SPEC §7.3). Stage 0 has one: show_scene. Every tool executes on the server, input is validated
// against its schema before running (eager input streaming may deliver truncated or invalid JSON).
import { isScene, SCENES } from "./scenes.ts";
import type { Scene } from "./scenes.ts";

export interface ToolDef {
  name: string;
  description: string;
  eager_input_streaming: true;
  input_schema: {
    type: "object";
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
}

export const TOOL_DEFS: ToolDef[] = [
  {
    name: "show_scene",
    description:
      "Открыть сцену на экране блогера без изменения данных. Вызывай, когда блогер просит что-то показать " +
      "(рацион, темы на сегодня, сценарии, конкурентов, настройки, камеру). За один ход показывай одну сцену.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: { scene: { type: "string", enum: [...SCENES], description: "Какую сцену открыть" } },
      required: ["scene"],
      additionalProperties: false,
    },
  },
];

export type ClientEvent =
  | { type: "scene"; data: { scene: Scene; data: Record<string, unknown> } }
  | { type: "status"; data: { text: string } }
  | { type: "toast"; data: { key: string; params?: Record<string, string | number> } }
  | { type: "tag"; data: { label: string } };

export interface ToolOutcome {
  /** Text returned to the model as the tool result. */
  result: string;
  isError: boolean;
  events: ClientEvent[];
}

export interface ToolState {
  /** One scene per turn (SPEC §12.1). */
  sceneShown: Scene | null;
}

export function validateShowScene(input: unknown): { ok: true; scene: Scene } | { ok: false; error: string } {
  if (typeof input !== "object" || input === null) return { ok: false, error: "input must be an object" };
  const keys = Object.keys(input);
  if (keys.length !== 1 || keys[0] !== "scene") return { ok: false, error: "only the field scene is allowed" };
  const scene = (input as Record<string, unknown>).scene;
  if (!isScene(scene)) return { ok: false, error: `scene must be one of ${SCENES.join(", ")}` };
  return { ok: true, scene };
}

export function runTool(name: string, input: unknown, state: ToolState): ToolOutcome {
  if (name === "show_scene") {
    const v = validateShowScene(input);
    if (!v.ok) return { result: `INVALID_INPUT: ${v.error}`, isError: true, events: [] };
    if (state.sceneShown) {
      return { result: `Сцена ${state.sceneShown} уже открыта в этом ходу, вторую не показываем.`, isError: true, events: [] };
    }
    state.sceneShown = v.scene;
    return {
      result: `Сцена ${v.scene} открыта.`,
      isError: false,
      events: [{ type: "scene", data: { scene: v.scene, data: {} } }],
    };
  }
  return { result: `Неизвестный инструмент ${name}`, isError: true, events: [] };
}
