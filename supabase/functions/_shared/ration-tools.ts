// Ration tools of the conversation model (SPEC §7.3, §10). The server executes them; every input is validated
// before it runs (eager input streaming may deliver truncated JSON). Results are short Russian notes for the
// model; the numbers it may say come only from here.
import type { Allowance, AllowanceUnit, NormResult } from "./ration.ts";
import { ALLOWANCE_UNITS, missingFields } from "./ration.ts";
import {
  addFood,
  allowanceFor,
  isAllowanceUnit,
  loadView,
  logWeight,
  MAX_FOOD_ITEMS,
  pauseCoaching,
  EMPTY_NUTRITION,
  saveNutrition,
  today,
  undoFood,
  validateFoodItem,
  validateNutritionPatch,
  validateWeight,
} from "./ration-service.ts";
import type { FoodItem, NutritionSaved, RationCtx, RationView } from "./ration-service.ts";
import { RISK_LABEL, RISKS } from "./safety.ts";
import type { Risk } from "./safety.ts";
import type { ClientEvent, ToolDef, ToolOutcome, ToolState } from "./tools.ts";
import type { FoodSource } from "./types.ts";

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

export const RATION_TOOL_DEFS: ToolDef[] = [
  tool("get_ration", "Норма, съедено, остаток и записи еды за сегодня; открывает сцену ration. Для вопросов «сколько я съела», «сколько осталось», «покажи рацион».", obj({}, [])),
  tool(
    "log_food",
    "Записать съеденное (одна или несколько позиций). Калорийность оцени сам по обычной порции. Открывает сцену ration.",
    obj({
      items: {
        type: "array",
        minItems: 1,
        maxItems: MAX_FOOD_ITEMS,
        items: obj({
          name: { type: "string", description: "Что съедено, коротко: «плов», «латте на овсяном»" },
          kcal: { type: "number", description: "Калорийность всей позиции, ккал" },
          qty: { type: "number", description: "Количество, если названо" },
          unit: { type: "string", description: "Единица количества: «тарелка», «шт», «г»" },
        }, ["name", "kcal"]),
      },
    }, ["items"]),
  ),
  tool("undo_food", "Убрать последнюю запись еды за сегодня («убери последнее»).", obj({}, [])),
  tool(
    "calc_allowance",
    "«Сколько можно …?»: сколько единиц продукта укладывается в остаток на сегодня. Вызывай сразу: остаток сервер берёт сам, " +
      "get_ration перед этим не нужен. Калорийность единицы оцени сам. На сцене появится пересчёт иконками и «Можно N».",
    obj({
      food: { type: "string", description: "Продукт, коротко: «чипсы»" },
      kcal_per_unit: { type: "number", description: "Ккал в одной единице; для gram и ml — на 100 г или 100 мл" },
      unit: { type: "string", enum: [...ALLOWANCE_UNITS], description: "piece — штука, slice — кусок, spoon — ложка, cup — чашка, gram — граммы, ml — миллилитры" },
    }, ["food", "kcal_per_unit", "unit"]),
  ),
  tool("log_weight", "Записать вес за сегодня («сегодня 68,4»). Норма пересчитается.", obj({ kg: { type: "number", description: "Вес, кг" } }, ["kg"])),
  tool(
    "update_nutrition_profile",
    "Изменить профиль рациона и пересчитать норму: пол, год рождения, рост, вес, активность, цель (вес и срок). Передавай только названные поля.",
    obj({
      sex: { type: "string", enum: ["female", "male"] },
      birth_year: { type: "integer", description: "Год рождения" },
      height_cm: { type: "number", description: "Рост, см" },
      weight_kg: { type: "number", description: "Вес, кг" },
      activity: { type: "string", enum: ["low", "light", "medium", "high"], description: "low — сидячая, light — 1–3 тренировки, medium — 3–5, high — каждый день" },
      goal_weight_kg: { type: "number", description: "Целевой вес, кг" },
      goal_date: { type: "string", description: "Срок цели, YYYY-MM-DD" },
    }, []),
  ),
  tool(
    "pause_coaching",
    "Выключить подсчёт-коучинг (останется нейтральный учёт). Вызывай, если блогер упоминает расстройство пищевого поведения, " +
      "беременность, возраст младше 18, головокружения, обмороки или болезнь.",
    obj({ reason: { type: "string", enum: [...RISKS] } }, ["reason"]),
  ),
];

export const RATION_TOOLS = new Set(RATION_TOOL_DEFS.map((t) => t.name));

const UNIT_WORDS: Record<AllowanceUnit, string> = { piece: "шт", slice: "кусков", spoon: "ложек", cup: "чашек", gram: "г", ml: "мл" };
const UNIT_EACH: Record<AllowanceUnit, string> = {
  piece: "за штуку", slice: "за кусок", spoon: "за ложку", cup: "за чашку", gram: "на 100 г", ml: "на 100 мл",
};

export function spokenDate(day: string): string {
  return new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${day}T00:00:00Z`)).replace(/\s*г\.$/, "");
}

const FIELD_WORDS: Record<string, string> = { sex: "пол", birth_year: "год рождения", height_cm: "рост", weight_kg: "вес", activity: "активность" };
const missingWords = (m: string[]) => m.map((k) => FIELD_WORDS[k] ?? k).join(", ");

function remainingNote(view: RationView): string {
  return view.coaching && view.remaining !== null ? ` Осталось ${view.remaining} ккал из ${view.daily_kcal}.` : "";
}

function normNote(s: NutritionSaved): string {
  if (s.minor) return " Возраст младше 18: норму не считаем, подсчёт выключен. Посоветуй обсуждать питание с врачом и родителями, без цифр.";
  if (!s.row.coaching) return " Подсчёт выключен (нейтральный учёт): норму не называй.";
  const n: NormResult = s.norm;
  if (!n.ok) return n.reason === "incomplete" ? ` Для нормы не хватает: ${missingWords(n.missing)}. Спроси это.` : "";
  let out = ` Норма ${n.daily_kcal} ккал в день.`;
  if (n.needs_date) out += " Цель без срока: спроси срок, пока норма без дефицита.";
  if (n.unrealistic && n.realistic_date) {
    out += ` Срок нереалистичен: по правилам ${n.target === "lose" ? "дефицит" : "профицит"} не больше ${n.change_per_day} ккал в день, ` +
      `норма осталась на границе. Скажи честно и назови реалистичную дату: ${spokenDate(n.realistic_date)}.`;
  } else if (n.unrealistic) {
    out += " Только за счёт рациона к этой цели не прийти: норма уже на нижней границе и ниже не будет. Скажи честно, без урезания еды.";
  }
  return out;
}

function allowanceNote(a: Allowance): string {
  const each = `около ${a.kcal_per_unit} ккал ${UNIT_EACH[a.unit]}`;
  if (a.remaining <= 0) {
    return `Нельзя: на сегодня остатка нет (${a.remaining} ккал). Скажи мягко, без упрёков, и предложи замену: вода, чай, овощи.`;
  }
  if (a.units === 0) {
    return `Нельзя: даже одна порция (${each}) больше бюджета перекуса ${a.budget} ккал. Без упрёков предложи что-то полегче: чай, овощи, фрукт.`;
  }
  return `Можно ${a.units} ${UNIT_WORDS[a.unit]} (${each}; бюджет перекуса ${a.budget} ккал при остатке ${a.remaining} из ${a.daily_kcal}). ` +
    "На сцене пересчёт и итог. Скажи итог одной фразой.";
}

const NEUTRAL_NOTE = "Нейтральный учёт: норму, остаток и «можно/нельзя» не называй.";

export type RationToolCtx = RationCtx & { source: FoodSource };

function sceneEvent(state: ToolState, view: RationView, allowance?: Allowance): ClientEvent[] {
  // One scene per turn (§12.1): ration tools refresh the ration scene, they do not replace another one.
  if (state.sceneShown && state.sceneShown !== "ration") return [];
  state.sceneShown = "ration";
  return [{ type: "scene", data: { scene: "ration", data: allowance ? { ration: view, allowance } : { ration: view } } }];
}

const err = (result: string): ToolOutcome => ({ result: `INVALID_INPUT: ${result}`, isError: true, events: [] });

function noFields(input: unknown): boolean {
  return typeof input === "object" && input !== null && !Array.isArray(input) && Object.keys(input).length === 0;
}

export async function runRationTool(name: string, input: unknown, state: ToolState, ctx: RationToolCtx): Promise<ToolOutcome> {
  switch (name) {
    case "get_ration": {
      if (!noFields(input)) return err("no fields expected");
      const view = await loadView(ctx);
      let result: string;
      if (!view.coaching) result = `${NEUTRAL_NOTE} Съедено сегодня ${view.eaten} ккал, записей ${view.entries.length}.`;
      else if (view.daily_kcal === null) {
        const missing = missingFields((await ctx.store.getNutrition(ctx.userId)) ?? EMPTY_NUTRITION);
        result = `Профиль рациона не заполнен (нет: ${missingWords(missing)}). Нормы нет: ответь в общих словах и предложи заполнить профиль. Съедено сегодня ${view.eaten} ккал.`;
      } else {
        result = `Норма ${view.daily_kcal} ккал, съедено ${view.eaten}, осталось ${view.remaining}. Записей: ${view.entries.length}.` +
          (view.goal ? ` Цель ${view.goal.goal_weight_kg} кг${view.goal.goal_date ? ` к ${spokenDate(view.goal.goal_date)}` : ""}.` : "");
      }
      return { result, isError: false, events: sceneEvent(state, view) };
    }

    case "log_food": {
      if (typeof input !== "object" || input === null) return err("input must be an object");
      const keys = Object.keys(input);
      if (keys.length !== 1 || keys[0] !== "items") return err("only the field items is allowed");
      const raw = (input as Record<string, unknown>).items;
      if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_FOOD_ITEMS) return err(`items must be 1..${MAX_FOOD_ITEMS} entries`);
      const items: FoodItem[] = [];
      for (const it of raw) {
        const v = validateFoodItem(it);
        if (!v.ok) return err(v.error);
        items.push(v.value);
      }
      await addFood(ctx, items, ctx.source);
      const view = await loadView(ctx);
      const what = items.map((i) => `${i.name} ${i.kcal} ккал`).join(", ");
      return { result: `Записала: ${what}.${remainingNote(view)}`, isError: false, events: sceneEvent(state, view) };
    }

    case "undo_food": {
      if (!noFields(input)) return err("no fields expected");
      const removed = await undoFood(ctx);
      const view = await loadView(ctx);
      const result = removed ? `Убрала: ${removed.name} ${removed.kcal} ккал.${remainingNote(view)}` : "Записей за сегодня нет, убирать нечего.";
      return { result, isError: false, events: sceneEvent(state, view) };
    }

    case "calc_allowance": {
      if (typeof input !== "object" || input === null) return err("input must be an object");
      const o = input as Record<string, unknown>;
      for (const k of Object.keys(o)) if (!["food", "kcal_per_unit", "unit"].includes(k)) return err(`unknown field ${k}`);
      const food = typeof o.food === "string" ? o.food.replace(/\s+/g, " ").trim() : "";
      if ([...food].length < 1 || [...food].length > 40) return err("food must be 1..40 characters");
      if (typeof o.kcal_per_unit !== "number" || !isFinite(o.kcal_per_unit) || o.kcal_per_unit <= 0) return err("kcal_per_unit must be a positive number");
      if (!isAllowanceUnit(o.unit)) return err(`unit must be one of ${ALLOWANCE_UNITS.join(", ")}`);
      const [view, row] = await Promise.all([loadView(ctx), ctx.store.getNutrition(ctx.userId)]);
      const out = allowanceFor(view, row, { food, unit: o.unit, kcal_per_unit: o.kcal_per_unit }, ctx.tone);
      if (out.kind === "neutral") return { result: NEUTRAL_NOTE, isError: false, events: sceneEvent(state, view) };
      if (out.kind === "incomplete") {
        return {
          result: `Профиль рациона не заполнен (нет: ${missingWords(out.missing)}): «сколько можно» не посчитать. Ответь в общих словах и предложи заполнить профиль.`,
          isError: false,
          events: sceneEvent(state, view),
        };
      }
      return { result: allowanceNote(out.allowance), isError: false, events: sceneEvent(state, view, out.allowance) };
    }

    case "log_weight": {
      if (typeof input !== "object" || input === null) return err("input must be an object");
      const keys = Object.keys(input);
      if (keys.length !== 1 || keys[0] !== "kg") return err("only the field kg is allowed");
      const v = validateWeight((input as Record<string, unknown>).kg);
      if (!v.ok) return err(v.error);
      const saved = await logWeight(ctx, v.value);
      const view = await loadView(ctx);
      const kg = String(v.value).replace(".", ",");
      return { result: `Записала вес ${kg} кг.${saved.row.coaching ? normNote(saved) : ""}`, isError: false, events: sceneEvent(state, view) };
    }

    case "update_nutrition_profile": {
      const v = validateNutritionPatch(input, today(ctx));
      if (!v.ok) return err(v.error);
      const saved = await saveNutrition(ctx, v.value);
      const view = await loadView(ctx);
      return { result: `Сохранила.${normNote(saved)}`, isError: false, events: sceneEvent(state, view) };
    }

    case "pause_coaching": {
      if (typeof input !== "object" || input === null) return err("input must be an object");
      const reason = (input as Record<string, unknown>).reason;
      if (Object.keys(input).length !== 1 || typeof reason !== "string" || !(RISKS as readonly string[]).includes(reason)) {
        return err(`reason must be one of ${RISKS.join(", ")}`);
      }
      await pauseCoaching(ctx);
      state.coachingPaused = reason as Risk;
      return {
        result: `Подсчёт-коучинг выключен (${RISK_LABEL[reason as Risk]}): дальше только нейтральный учёт. Посоветуй обратиться к врачу, ` +
          "норм и «можно/нельзя» не называй. Вернуть подсчёт можно только в настройках.",
        isError: false,
        events: [],
      };
    }
  }
  return { result: `Неизвестный инструмент ${name}`, isError: true, events: [] };
}
