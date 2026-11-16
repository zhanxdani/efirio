// Model tools (SPEC §7.3). Stage 0: show_scene; stage 1: tag_object. Every tool executes on the server, input is validated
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
  {
    name: "tag_object",
    description:
      "Подписать предмет в видоискателе камеры: метка появится у руки блогера. Вызывай, когда называешь предмет, " +
      "который видишь на приложенном кадре (например, на вопрос «что у меня в руках»). Только когда камера включена. " +
      "Подпись — 1–3 слова по-русски, строчными, без процентов и оценок.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: { label: { type: "string", description: "Короткое название предмета, например «пачка чипсов»" } },
      required: ["label"],
      additionalProperties: false,
    },
  },
];

export const TAG_MAX = 40;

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
  /** A camera frame came with this turn (F-24): tag_object works only then. */
  cameraOn?: boolean;
  /** Labels tagged this turn (at most 3, F-25). */
  tags?: string[];
}

export function validateTagObject(input: unknown): { ok: true; label: string } | { ok: false; error: string } {
  if (typeof input !== "object" || input === null) return { ok: false, error: "input must be an object" };
  const keys = Object.keys(input);
  if (keys.length !== 1 || keys[0] !== "label") return { ok: false, error: "only the field label is allowed" };
  const raw = (input as Record<string, unknown>).label;
  if (typeof raw !== "string") return { ok: false, error: "label must be a string" };
  const label = raw.replace(/\s+/g, " ").replace(/\d+\s*%/g, "").trim();
  if ([...label].length < 1 || [...label].length > TAG_MAX) return { ok: false, error: `label must be 1..${TAG_MAX} characters` };
  return { ok: true, label };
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
  if (name === "tag_object") {
    const v = validateTagObject(input);
    if (!v.ok) return { result: `INVALID_INPUT: ${v.error}`, isError: true, events: [] };
    if (!state.cameraOn) return { result: "Камера выключена: подписывать нечего.", isError: true, events: [] };
    const tags = (state.tags ??= []);
    if (tags.length >= 3) return { result: "Больше трёх меток за ход не ставим.", isError: true, events: [] };
    tags.push(v.label);
    return { result: `Метка «${v.label}» показана.`, isError: false, events: [{ type: "tag", data: { label: v.label } }] };
  }
  return { result: `Неизвестный инструмент ${name}`, isError: true, events: [] };
}
