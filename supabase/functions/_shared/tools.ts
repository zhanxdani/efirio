// Model tools (SPEC §7.3). Stage 0: show_scene; stage 1: tag_object; stage 2: the ration tools (ration-tools.ts);
// stage 3: the content tools (content-tools.ts); smarter Efi: remember / forget (memory-tools.ts).
// Every tool executes on the server, input is validated against its schema before running (eager input streaming
// may deliver truncated or invalid JSON).
import { locationCards, scriptsView, todayView } from "./content-service.ts";
import type { ContentCtx } from "./content-service.ts";
import { CONTENT_TOOL_DEFS, CONTENT_TOOLS, runContentTool } from "./content-tools.ts";
import { MEMORY_TOOL_DEFS, MEMORY_TOOLS, runMemoryTool } from "./memory-tools.ts";
import { loadView } from "./ration-service.ts";
import { researchView } from "./research-service.ts";
import { RESEARCH_TOOL_DEFS, RESEARCH_TOOLS, runResearchTool } from "./research-tools.ts";
import type { ResearchToolCtx } from "./research-tools.ts";
import { RATION_TOOL_DEFS, RATION_TOOLS, runRationTool } from "./ration-tools.ts";
import type { RationToolCtx } from "./ration-tools.ts";
import type { Risk } from "./safety.ts";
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

export const BASE_TOOL_DEFS: ToolDef[] = [
  {
    name: "show_scene",
    description:
      "Открыть сцену на экране блогера без изменения данных. Вызывай, когда блогер просит что-то показать " +
      "(рацион, темы на сегодня, сценарии, конкурентов, настройки, камеру, дело на 10 минут — task). За один ход показывай одну сцену.",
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

export const TOOL_DEFS: ToolDef[] = [
  ...BASE_TOOL_DEFS, ...RATION_TOOL_DEFS, ...CONTENT_TOOL_DEFS, ...RESEARCH_TOOL_DEFS, ...MEMORY_TOOL_DEFS,
];

/** What a tool may touch: the ration (stage 2) and, in a conversation turn, the content (stage 3). */
export type ToolCtx = RationToolCtx & { content?: ContentCtx; research?: ResearchToolCtx };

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
  /** Coaching was switched off this turn (§10.3), by the server or by pause_coaching. */
  coachingPaused?: Risk | null;
  /** The gentle mode is on (safety.ts, crisisActive): remember is refused. */
  crisis?: boolean;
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

/** Runs any tool of the conversation model. The ration and content tools and show_scene read the store. */
export async function executeTool(name: string, input: unknown, state: ToolState, ctx: ToolCtx): Promise<ToolOutcome> {
  if (RATION_TOOLS.has(name)) return await runRationTool(name, input, state, ctx);
  if (MEMORY_TOOLS.has(name)) return await runMemoryTool(name, input, state, ctx);
  if (RESEARCH_TOOLS.has(name)) {
    if (!ctx.research) return { result: `Инструмент ${name} здесь недоступен.`, isError: true, events: [] };
    return await runResearchTool(name, input, state, ctx.research);
  }
  if (CONTENT_TOOLS.has(name)) {
    if (!ctx.content) return { result: `Инструмент ${name} здесь недоступен.`, isError: true, events: [] };
    return await runContentTool(name, input, state, ctx.content);
  }
  const out = runTool(name, input, state);
  // Scenes open with their data, so they are never shown empty when there is something to show.
  if (name === "show_scene" && !out.isError) {
    let data: Record<string, unknown> | null = null;
    if (state.sceneShown === "ration") data = { ration: await loadView(ctx) };
    else if (ctx.content && state.sceneShown === "today") data = { today: await todayView(ctx.content) };
    else if (ctx.content && state.sceneShown === "scripts") data = { scripts: await scriptsView(ctx.content) };
    else if (ctx.content && state.sceneShown === "locations") data = { locations: await locationCards(ctx.content) };
    else if (ctx.research && state.sceneShown === "research") {
      const p = ctx.research.profile;
      data = { research: await researchView(ctx.research.deps.store, p.id, p.timezone, ctx.research.deps.now()) };
    }
    if (data) for (const ev of out.events) if (ev.type === "scene") ev.data.data = data;
  }
  return out;
}
