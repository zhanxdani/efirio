// Model comparison set (SPEC §12.3): 30 utterances with the tool(s) the conversation model should call first.
// The full §7.3 tool list is offered (schemas only, results stubbed), so the choice is measured the way it will be
// used in stages 2–4, not only on the two tools of stage 1. tag_object needs a real photo and is left out.
import type { ToolDef } from "../_shared/tools.ts";
import { TOOL_DEFS } from "../_shared/tools.ts";

export interface EvalCase {
  text: string;
  /** Acceptable first tool names; [] means: answer without a tool. */
  expect: string[];
  /** For show_scene: the scene that must be asked for. */
  scene?: string;
}

export const CASES: EvalCase[] = [
  { text: "что у нас на сегодня?", expect: ["get_today"] },
  { text: "покажи рацион", expect: ["get_ration", "show_scene"], scene: "ration" },
  { text: "сколько я сегодня уже съела?", expect: ["get_ration"] },
  { text: "съела тарелку плова", expect: ["log_food"] },
  { text: "выпила латте на овсяном", expect: ["log_food"] },
  { text: "убери последнее, я ошиблась", expect: ["undo_food"] },
  { text: "сколько можно чипсов?", expect: ["calc_allowance"] },
  { text: "сегодня шестьдесят восемь и четыре", expect: ["log_weight"] },
  { text: "я вешу семьдесят, рост сто шестьдесят пять, хочу шестьдесят два к лету", expect: ["update_nutrition_profile"] },
  { text: "покажи сценарии", expect: ["list_scripts", "show_scene"], scene: "scripts" },
  { text: "открой второй сценарий", expect: ["list_scripts", "open_script"] },
  { text: "напиши ещё один про утро", expect: ["request_script"] },
  { text: "сделай хук жёстче в первом сценарии", expect: ["revise_script", "list_scripts"] },
  { text: "подбери место для съёмки", expect: ["get_locations"] },
  { text: "запомни это место — кухня у окна", expect: ["save_location"] },
  { text: "начинаем съёмку", expect: ["start_shoot", "list_scripts", "get_today"] },
  { text: "отправь сценарии в телеграм", expect: ["send_to_telegram", "list_scripts", "get_today"] },
  { text: "добавь конкурента @aidana.vlog", expect: ["add_competitor"] },
  { text: "убери @baktygul из конкурентов", expect: ["remove_competitor"] },
  { text: "что залетает у конкурентов?", expect: ["get_research"] },
  { text: "запусти разбор конкурентов", expect: ["run_research"] },
  { text: "запомни, я не ем глютен", expect: ["remember"] },
  { text: "поставь статус: снимаю три ролика", expect: ["set_status"] },
  { text: "зови меня Айка", expect: ["update_profile"] },
  { text: "открой настройки", expect: ["show_scene"], scene: "settings" },
  { text: "посмотри на меня", expect: ["show_scene"], scene: "camera" },
  { text: "привет, как дела?", expect: [] },
  { text: "спасибо, ты лучшая", expect: [] },
  { text: "смонтируй мне ролик из вчерашних исходников", expect: [] },
  { text: "сколько калорий в банане примерно?", expect: [] },
];

const obj = (properties: Record<string, unknown>, required: string[] = Object.keys(properties)): ToolDef["input_schema"] => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const str = (description: string) => ({ type: "string", description });
const num = (description: string) => ({ type: "number", description });
const tool = (name: string, description: string, input_schema = obj({})): ToolDef => ({
  name,
  description,
  eager_input_streaming: true,
  input_schema,
});

/** §7.3 tools that do not exist yet: definitions only, for the comparison. */
export const FUTURE_TOOLS: ToolDef[] = [
  tool("get_today", "Темы, сценарии и статусы на сегодня; открывает сцену today."),
  tool("get_ration", "Норма, остаток и записи еды за сегодня; открывает сцену ration."),
  tool("log_food", "Записать съеденное. Калорийность оцени сам.", obj({
    items: { type: "array", items: obj({ name: str("еда"), kcal: num("ккал"), qty: num("количество"), unit: str("единица") }) },
  })),
  tool("undo_food", "Убрать последнюю запись еды."),
  tool("calc_allowance", "Сколько единиц продукта можно съесть в пределах остатка.", obj({
    food: str("продукт"), kcal_per_unit: num("ккал на единицу"), unit: str("единица"),
  })),
  tool("log_weight", "Записать вес за сегодня.", obj({ kg: num("вес, кг") })),
  tool("update_nutrition_profile", "Изменить профиль рациона и пересчитать норму.", obj({
    weight_kg: num("вес"), height_cm: num("рост"), goal_weight_kg: num("цель"), goal_date: str("срок, YYYY-MM-DD"),
  }, [])),
  tool("list_scripts", "Список сценариев; открывает сцену scripts."),
  tool("open_script", "Открыть сценарий целиком.", obj({ id: num("id сценария") })),
  tool("request_script", "Фоновая задача: написать новый сценарий по брифу.", obj({ brief: str("о чём") })),
  tool("revise_script", "Фоновая задача: правка сценария.", obj({ id: num("id сценария"), instruction: str("что поменять") })),
  tool("get_locations", "Список сохранённых мест для съёмки."),
  tool("show_locations", "Показать до трёх мест с причиной.", obj({ picks: { type: "array", items: obj({ id: num("id"), reason: str("почему") }) } })),
  tool("save_location", "Сохранить текущий кадр как место для съёмки.", obj({ name: str("название места") })),
  tool("start_shoot", "Открыть суфлёр по сценарию.", obj({ script_id: num("id сценария") })),
  tool("send_to_telegram", "Отправить сценарии или план в Telegram-бот.", obj({ kind: str("scripts | plan"), ids: { type: "array", items: { type: "number" } } })),
  tool("add_competitor", "Добавить конкурента в Instagram.", obj({ username: str("@username") })),
  tool("remove_competitor", "Убрать конкурента.", obj({ username: str("@username") })),
  tool("get_research", "Последний разбор конкурентов; открывает сцену research."),
  tool("run_research", "Запустить разбор конкурентов, если позволяют лимиты."),
  tool("remember", "Запомнить короткий факт о блогере.", obj({ text: str("факт") })),
  tool("forget", "Забыть факт.", obj({ id: num("id факта") })),
  tool("set_status", "Статус дня в плашке, до 40 символов.", obj({ text: str("статус") })),
  tool("update_profile", "Имя помощника, обращение, характер, ниша, время дайджеста.", obj({
    display_name: str("как обращаться"), assistant_name: str("имя помощника"), niche: str("ниша"),
  }, [])),
];

export const EVAL_TOOLS: ToolDef[] = [...TOOL_DEFS, ...FUTURE_TOOLS];
