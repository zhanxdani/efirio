// Research tools of the conversation model (SPEC §7.3, §4.9): add_competitor, remove_competitor, get_research,
// run_research. Every input is validated; usernames are normalized («@Aidana.Vlog», links) and checked (F-44).
import { MAX_COMPETITORS, normalizeUsername, researchNote, researchView, startRun } from "./research-service.ts";
import type { ResearchDeps } from "./research-service.ts";
import type { Scene } from "./scenes.ts";
import type { ClientEvent, ToolDef, ToolOutcome, ToolState } from "./tools.ts";
import type { Profile } from "./types.ts";

const tool = (name: string, description: string, properties: Record<string, unknown>, required: string[]): ToolDef => ({
  name,
  description,
  eager_input_streaming: true,
  input_schema: { type: "object", properties, required, additionalProperties: false },
});

export const RESEARCH_TOOL_DEFS: ToolDef[] = [
  tool("add_competitor", "Добавить конкурента в Instagram (до десяти). Формат @username.", { username: { type: "string" } }, ["username"]),
  tool("remove_competitor", "Убрать конкурента.", { username: { type: "string" } }, ["username"]),
  tool("get_research", "Последний разбор конкурентов: сколько роликов, какие темы залетают; открывает сцену research.", {}, []),
  tool(
    "run_research",
    "Запустить разбор конкурентов сейчас (первый — после добавления конкурентов). Идёт несколько минут в фоне: скажи об этом честно.",
    {},
    [],
  ),
];

export const RESEARCH_TOOLS = new Set(RESEARCH_TOOL_DEFS.map((t) => t.name));

export interface ResearchToolCtx {
  deps: ResearchDeps;
  profile: Profile;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function scene(state: ToolState, s: Scene, data: Record<string, unknown>): ClientEvent[] {
  if (state.sceneShown) return [];
  state.sceneShown = s;
  return [{ type: "scene", data: { scene: s, data } }];
}

export async function runResearchTool(name: string, input: unknown, state: ToolState, ctx: ResearchToolCtx): Promise<ToolOutcome> {
  if (!isObj(input)) return { result: "INVALID_INPUT: input must be an object", isError: true, events: [] };
  const { deps, profile } = ctx;
  const view = () => researchView(deps.store, profile.id, profile.timezone, deps.now());

  if (name === "add_competitor" || name === "remove_competitor") {
    if (Object.keys(input).some((k) => k !== "username")) return { result: "INVALID_INPUT: only username", isError: true, events: [] };
    const username = normalizeUsername(input.username);
    if (!username) return { result: "Это не похоже на имя аккаунта Instagram: латиница, цифры, точка и подчёркивание.", isError: true, events: [] };
    if (name === "remove_competitor") {
      const ok = await deps.store.removeCompetitor(profile.id, username);
      const v = await view();
      return { result: ok ? `@${username} убран.` : `@${username} в списке не было.`, isError: !ok, events: scene(state, "research", { research: v }) };
    }
    const list = await deps.store.listCompetitors(profile.id);
    if (list.some((c) => c.username === username)) return { result: `@${username} уже в списке.`, isError: false, events: [] };
    if (list.length >= MAX_COMPETITORS) return { result: "Уже десять конкурентов, больше нельзя. Предложи убрать кого-то.", isError: true, events: [] };
    await deps.store.addCompetitor(profile.id, username);
    const v = await view();
    return {
      result: `@${username} добавлен. Конкурентов: ${list.length + 1}. Предложи запустить первый разбор.`,
      isError: false,
      events: scene(state, "research", { research: v }),
    };
  }

  if (name === "get_research") {
    if (Object.keys(input).length) return { result: "INVALID_INPUT: no fields expected", isError: true, events: [] };
    const v = await view();
    return { result: researchNote(v), isError: false, events: scene(state, "research", { research: v }) };
  }

  if (name === "run_research") {
    if (Object.keys(input).length) return { result: "INVALID_INPUT: no fields expected", isError: true, events: [] };
    const first = !(await deps.store.latestRun(profile.id));
    const r = await startRun(deps, profile.id, first ? "first" : "manual");
    if (!r.ok) {
      const why = r.code === "no_competitors" ? "Конкурентов нет: сначала добавь хотя бы одного."
        : r.code === "running" ? "Разбор уже идёт, подожди."
        : r.code === "daily_limit" ? "Разбор вручную — раз в день, сегодня он уже был. Скажи блогеру: новые ролики конкурентов разберутся ночью сами, утром будут темы."
        : "Платные функции сейчас на перерыве, разбор запустить нельзя.";
      return { result: why, isError: true, events: [] };
    }
    const v = await view();
    return {
      result: "Разбор запущен: сбор роликов, расшифровка и анализ займут от нескольких минут до получаса. Скажи это блогеру честно.",
      isError: false,
      events: scene(state, "research", { research: v }),
    };
  }
  return { result: `Неизвестный инструмент ${name}`, isError: true, events: [] };
}
