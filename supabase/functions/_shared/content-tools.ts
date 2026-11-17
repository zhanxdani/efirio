// Content tools of the conversation model (SPEC §7.3): today, scripts, background writing, places, shooting,
// Telegram, the content profile. The server executes them; every input is validated before it runs.
import {
  day,
  ensureTopics,
  locationCards,
  saveLocation,
  scriptsNote,
  scriptsView,
  sendScripts,
  shootData,
  startJob,
  todayNote,
  todayView,
  validateBrief,
  validateInstruction,
  validateLocationName,
} from "./content-service.ts";
import type { ContentCtx, StartResult } from "./content-service.ts";
import type { Scene } from "./scenes.ts";
import type { ProfilePatch } from "./store.ts";
import type { ClientEvent, ToolDef, ToolOutcome, ToolState } from "./tools.ts";

const obj = (properties: Record<string, unknown>, required: string[]): ToolDef["input_schema"] => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const tool = (name: string, description: string, input_schema: ToolDef["input_schema"]): ToolDef => ({
  name,
  description,
  eager_input_streaming: true,
  input_schema,
});

export const CONTENT_TOOL_DEFS: ToolDef[] = [
  tool("get_today", "Темы, сценарии и статусы на сегодня; открывает сцену today. Для «что у нас на сегодня?». Если тем нет, сам начнёт их писать по нише.", obj({}, [])),
  tool("list_scripts", "Список сценариев; открывает сцену scripts («покажи сценарии»).", obj({}, [])),
  tool("open_script", "Открыть сценарий целиком (сцена script). id бери из результатов get_today или list_scripts.", obj({ id: { type: "integer" } }, ["id"])),
  tool(
    "request_script",
    "Фоновая задача: написать новый сценарий по брифу («напиши ещё один про утро»). Займёт 10–40 секунд: скажи «пишу», о готовности сообщу отдельно.",
    obj({ brief: { type: "string", description: "О чём сценарий, коротко, словами блогера" } }, ["brief"]),
  ),
  tool(
    "revise_script",
    "Фоновая задача: новая версия сценария по правке («сделай хук жёстче», «перепиши второй под кухню»). id из get_today или list_scripts.",
    obj({ id: { type: "integer" }, instruction: { type: "string", description: "Что поменять" } }, ["id", "instruction"]),
  ),
  tool("get_locations", "Список сохранённых мест для съёмки (без сцены).", obj({}, [])),
  tool(
    "show_locations",
    "Показать до трёх мест для съёмки с короткой причиной (сцена locations). Перед этим вызови get_locations.",
    obj({
      picks: {
        type: "array",
        maxItems: 3,
        items: obj({ id: { type: "integer" }, reason: { type: "string", description: "Почему это место, до 60 символов" } }, ["id", "reason"]),
      },
    }, ["picks"]),
  ),
  tool("save_location", "Сохранить текущий кадр как место для съёмки («запомни это место — кухня у окна»). Только когда камера включена.", obj({ name: { type: "string", description: "Название места" } }, ["name"])),
  tool(
    "start_shoot",
    "Открыть суфлёр по сценарию («начать съёмку»). Без id — первый неснятый сценарий на сегодня. Дальше ты молчишь: блогер говорит «дальше», «назад», «снято», «стоп».",
    obj({ script_id: { type: "integer" } }, []),
  ),
  tool(
    "send_to_telegram",
    "Отправить сценарии в Telegram-бот («отправь в телеграм»). Без ids — все сценарии на сегодня.",
    obj({ kind: { type: "string", enum: ["scripts"] }, ids: { type: "array", maxItems: 10, items: { type: "integer" } } }, ["kind"]),
  ),
  tool(
    "update_profile",
    "Изменить профиль: как обращаться к блогеру, имя помощника, ниша, тон блога, время утреннего дайджеста. Передавай только названные поля.",
    obj({
      display_name: { type: "string" },
      assistant_name: { type: "string" },
      niche: { type: "string" },
      blog_tone: { type: "string" },
      digest_time: { type: "string", description: "ЧЧ:ММ, например 08:30" },
    }, []),
  ),
];

export const CONTENT_TOOLS = new Set(CONTENT_TOOL_DEFS.map((t) => t.name));

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;
const invalid = (error: string): ToolOutcome => ({ result: `INVALID_INPUT: ${error}`, isError: true, events: [] });
const onlyKeys = (o: Record<string, unknown>, keys: string[]) => Object.keys(o).every((k) => keys.includes(k));

/** One scene per turn (§12.1): a second one is not sent, the work is still done. */
function scene(state: ToolState, s: Scene, data: Record<string, unknown>): ClientEvent[] {
  if (state.sceneShown) return [];
  state.sceneShown = s;
  return [{ type: "scene", data: { scene: s, data } }];
}

function startNote(r: StartResult, what: string): string | null {
  if (r.ok) return null;
  if (r.code === "limit_scripts") return "Лимит сценариев на сегодня исчерпан, обновится в полночь. Скажи это блогеру.";
  if (r.code === "cap_reached" || r.code === "paused") return "Платные функции сейчас на перерыве, писать нельзя. Скажи это блогеру.";
  return `Не получилось начать: ${what}.`;
}

export async function runContentTool(name: string, input: unknown, state: ToolState, ctx: ContentCtx): Promise<ToolOutcome> {
  if (!isObj(input)) return invalid("input must be an object");

  switch (name) {
    case "get_today": {
      if (!onlyKeys(input, [])) return invalid("no fields expected");
      const started = await ensureTopics(ctx);
      const view = await todayView(ctx);
      const limitNote = started ? startNote(started, "темы") : null;
      const note = started?.ok ? "Тем на сегодня не было: начала писать три темы со сценариями по нише, это займёт около полуминуты." : limitNote ?? todayNote(view);
      return { result: note, isError: false, events: scene(state, "today", { today: view }) };
    }

    case "list_scripts": {
      if (!onlyKeys(input, [])) return invalid("no fields expected");
      const view = await scriptsView(ctx);
      return { result: scriptsNote(view), isError: false, events: scene(state, "scripts", { scripts: view }) };
    }

    case "open_script": {
      if (!onlyKeys(input, ["id"]) || !isInt(input.id)) return invalid("id must be a positive integer");
      const s = await ctx.store.getScript(ctx.userId, input.id);
      if (!s) return { result: "Такого сценария нет.", isError: true, events: [] };
      return {
        result: `Открыт сценарий «${s.title}». Хук: ${s.hook}. Шагов: ${s.beats.length}, около ${s.duration_sec} секунд.`,
        isError: false,
        events: scene(state, "script", shootData(s)),
      };
    }

    case "request_script": {
      if (!onlyKeys(input, ["brief"])) return invalid("only brief is allowed");
      const brief = validateBrief(input.brief);
      if (!brief) return invalid("brief must be 3..300 characters");
      const r = await startJob(ctx, "script", { brief });
      const fail = startNote(r, "сценарий");
      if (fail) return { result: fail, isError: !r.ok, events: [] };
      const view = await scriptsView(ctx);
      return { result: "Задача поставлена: сценарий пишется в фоне, 10–40 секунд. Скажи «пишу», о готовности сообщу.", isError: false, events: scene(state, "scripts", { scripts: view }) };
    }

    case "revise_script": {
      if (!onlyKeys(input, ["id", "instruction"]) || !isInt(input.id)) return invalid("id must be a positive integer");
      const instruction = validateInstruction(input.instruction);
      if (!instruction) return invalid("instruction must be 3..300 characters");
      const s = await ctx.store.getScript(ctx.userId, input.id);
      if (!s) return { result: "Такого сценария нет.", isError: true, events: [] };
      const r = await startJob(ctx, "revise", { script_id: s.id, instruction });
      const fail = startNote(r, "правку");
      if (fail) return { result: fail, isError: !r.ok, events: [] };
      const view = await scriptsView(ctx);
      return { result: `Правка «${s.title}» пишется в фоне. Скажи «переписываю», о готовности сообщу.`, isError: false, events: scene(state, "scripts", { scripts: view }) };
    }

    case "get_locations": {
      if (!onlyKeys(input, [])) return invalid("no fields expected");
      const rows = await ctx.store.listLocations(ctx.userId);
      if (rows.length === 0) return { result: "Сохранённых мест нет. Предложи сохранить первое: включить камеру и сказать «запомни это место».", isError: false, events: [] };
      return { result: `Места (id не произносить):\n${rows.map((l) => `id ${l.id}: ${l.name}`).join("\n")}`, isError: false, events: [] };
    }

    case "show_locations": {
      if (!onlyKeys(input, ["picks"]) || !Array.isArray(input.picks)) return invalid("picks must be an array");
      const picks: { id: number; reason: string }[] = [];
      for (const p of input.picks.slice(0, 3)) {
        if (!isObj(p) || !isInt(p.id) || typeof p.reason !== "string") return invalid("each pick needs id and reason");
        picks.push({ id: p.id, reason: p.reason.replace(/\s+/g, " ").trim().slice(0, 60) });
      }
      const cards = await locationCards(ctx, picks);
      return {
        result: cards.length ? `Показаны места: ${cards.map((c) => c.name).join(", ")}.` : "Мест нет: предложи сохранить первое.",
        isError: false,
        events: scene(state, "locations", { locations: cards }),
      };
    }

    case "save_location": {
      if (!onlyKeys(input, ["name"])) return invalid("only name is allowed");
      const name = validateLocationName(input.name);
      if (!name) return invalid("name must be 1..60 characters");
      const r = await saveLocation(ctx, name, ctx.frame);
      if (!r.ok) {
        const why = r.code === "no_frame" ? "Камера выключена: нечего сохранить. Предложи включить камеру." : r.code === "too_many" ? "Уже сохранено десять мест, больше нельзя." : "Кадр слишком большой.";
        return { result: why, isError: true, events: [] };
      }
      return { result: `Место «${name}» сохранено.`, isError: false, events: [{ type: "toast", data: { key: "location_saved", params: { name } } }] };
    }

    case "start_shoot": {
      if (!onlyKeys(input, ["script_id"])) return invalid("only script_id is allowed");
      let s = null;
      if (input.script_id !== undefined) {
        if (!isInt(input.script_id)) return invalid("script_id must be a positive integer");
        s = await ctx.store.getScript(ctx.userId, input.script_id);
      } else {
        const today = await ctx.store.listScripts(ctx.userId, { day: day(ctx), limit: 20 });
        s = [...today].reverse().find((x) => x.status !== "shot" && x.status !== "writing") ?? null;
      }
      if (!s) return { result: "Сценария для съёмки нет: предложи сначала открыть темы на сегодня.", isError: true, events: [] };
      return {
        result: `Суфлёр открыт: «${s.title}». Дальше молчи: блогер управляет словами «дальше», «назад», «снято», «стоп».`,
        isError: false,
        events: scene(state, "shoot", shootData(s)),
      };
    }

    case "send_to_telegram": {
      if (!onlyKeys(input, ["kind", "ids"]) || input.kind !== "scripts") return invalid("kind must be scripts");
      const ids = input.ids === undefined ? [] : input.ids;
      if (!Array.isArray(ids) || !ids.every(isInt)) return invalid("ids must be positive integers");
      const r = await sendScripts(ctx, ids);
      if (!r.ok) {
        const why = r.code === "nothing_to_send" ? "Отправлять нечего: сценариев нет." : r.code === "bot_blocked" ? "Бот заблокирован у блогера: отправить нельзя. Попроси разблокировать бота." : "Telegram не ответил, попробуй позже.";
        return { result: why, isError: true, events: [] };
      }
      return { result: `Отправлено в Telegram: ${r.sent}.`, isError: false, events: [{ type: "toast", data: { key: "telegram_sent", params: { n: r.sent } } }] };
    }

    case "update_profile": {
      const keys = ["display_name", "assistant_name", "niche", "blog_tone", "digest_time"];
      if (!onlyKeys(input, keys) || Object.keys(input).length === 0) return invalid(`fields: ${keys.join(", ")}`);
      const patch: ProfilePatch = {};
      for (const k of ["display_name", "assistant_name", "niche", "blog_tone"] as const) {
        if (input[k] === undefined) continue;
        if (typeof input[k] !== "string") return invalid(`${k} must be a string`);
        const v = (input[k] as string).replace(/\s+/g, " ").trim();
        const max = k === "niche" || k === "blog_tone" ? 120 : 40;
        if ([...v].length < 1 || [...v].length > max) return invalid(`${k} must be 1..${max} characters`);
        patch[k] = v;
      }
      if (input.digest_time !== undefined) {
        const m = typeof input.digest_time === "string" ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(input.digest_time.trim()) : null;
        if (!m) return invalid("digest_time must be HH:MM");
        patch.digest_time = `${m[1]!.padStart(2, "0")}:${m[2]}`;
      }
      await ctx.store.patchProfile(ctx.userId, patch);
      Object.assign(ctx.profile, patch);
      return { result: "Профиль обновлён.", isError: false, events: [{ type: "toast", data: { key: "profile_saved" } }] };
    }
  }
  return { result: `Неизвестный инструмент ${name}`, isError: true, events: [] };
}
