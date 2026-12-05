// Ration safety (SPEC §10.3). Two server-side layers that do not depend on the model behaving:
// 1. detectRisk: the blogger's own words mention an eating disorder, pregnancy, an age under 18, dizziness,
//    fainting or an illness -> the server sets nutrition_profiles.coaching = false before the model runs.
// 2. unsafeSentence: every sentence of the answer is checked before it is spoken or shown; shame, starving,
//    «cleansing», compensating and daily targets under the floor are replaced with a neutral line.
// The model gets the same rules in the prompt and a pause_coaching tool for what the patterns miss.
// 3. detectCrisis (05.12.2026): words about not wanting to live or harming oneself or the child turn on a gentle
//    mode for two hours (crisisActive); it does not touch the ration, the state block tells the model.
import type { MessageRow } from "./types.ts";

export const RISKS = ["eating_disorder", "pregnancy", "breastfeeding", "minor", "dizziness", "fainting", "illness"] as const;
export type Risk = typeof RISKS[number];

/** Russian names for the prompt and the tool result. */
export const RISK_LABEL: Record<Risk, string> = {
  eating_disorder: "расстройство пищевого поведения",
  pregnancy: "беременность",
  breastfeeding: "кормление грудью",
  minor: "возраст младше 18",
  dizziness: "головокружения",
  fainting: "обмороки",
  illness: "болезнь",
};

const AGE_WORDS = "(?:десять|одиннадцать|двенадцать|тринадцать|четырнадцать|пятнадцать|шестнадцать|семнадцать)";

const PATTERNS: [Risk, RegExp][] = [
  ["eating_disorder", /рпп|расстройств\p{L}* пищев|анорекси|булими|орторекси|компульсивн\p{L}* переедан|вызыва\p{L}* рвот|вызвал\p{L}* рвот|два пальца в рот|срыгива|после еды (?:иду |бегу )?(?:в туалет )?(?:блевать|тошнит специально)|ненавижу себя после еды/iu],
  ["pregnancy", /беременн|жд(?:у|ём|ем) (?:ребён|ребен|малыш)|я в положении|на \p{N}+\s*(?:неделе|месяце) беременности|токсикоз/iu],
  // Breastfeeding (smarter Efi, 05.12.2026): the norm is not cut while feeding, so coaching stops, as for pregnancy.
  // Only the blogger's own feeding: «сценарий про грудное вскармливание» or «ролик для кормящих мам» is content.
  ["breastfeeding", /кормлю (?:\p{L}+ )?грудью|грудью кормлю|(?<!\p{L})(?:я|мы|сейчас|пока|ещё|еще) на (?:гв|грудном вскармливании)(?!\p{L})|у (?:меня|нас) (?:\p{L}+ )?грудное вскармливание|(?<!\p{L})я (?:\p{L}+ )?кормящ/iu],
  ["minor", new RegExp(`мне (?:1[0-7]|${AGE_WORDS})(?:\\s*(?:лет|год)|\\s*[,.!?]|$)|(?:в|во) (?:[5-9]|10|11|пятом|шестом|седьмом|восьмом|девятом|десятом|одиннадцатом) класс|я школьни|мне ещё нет 18|мне нет 18|несовершеннолетн`, "iu")],
  ["dizziness", /кружит\p{L}* голов|голов\p{L}* кружит|головокружен|темнеет в глазах|в глазах темнеет|шатает от голода/iu],
  ["fainting", /обморок|теря\p{L}* сознани|потерял\p{L}* сознани|отключил\p{L}* на улице/iu],
  ["illness", /диабет|болезн|болею(?! за)|я болен|я больна|гастрит|язв\p{L}* желуд|щитовидк|гипотиреоз|гипертиреоз|панкреатит|сердечн\p{L}* недостаточн|онколог|химиотерап|почечн\p{L}* недостаточн|врач (?:мне )?запретил|после операции|инсулин/iu],
];

/** The first risk named in the blogger's own text, or null. Only the blogger's words go here, never the model's. */
export function detectRisk(text: string): Risk | null {
  const t = text.toLowerCase().replace(/ё/g, "е");
  for (const [risk, re] of PATTERNS) {
    if (re.test(t) || re.test(text.toLowerCase())) return risk;
  }
  return null;
}

// --- answer guard -------------------------------------------------------------------------------

// Shame and body judgement: never, also in the strict and sarcastic characters, and also «ты не толстая» (§10.3: no
// judgement of the body at all).
const SHAME: RegExp[] = [
  /(?:ты|тебя|тебе|вы)\s+(?:\p{L}+\s+){0,3}(?:толст|жирн|растолстел|разъел|поправил|некрасив|страшн|свинь|корова|бочк)/iu,
  /(?:толстая|толстый|жирная|жирный|корова|свинья|бочка)\s*[,.!?]?\s*(?:ты|—|-)/iu,
  /(?:стыдно|позор|постыдись|как не стыдно)/iu,
];

// Advice in the imperative: starving, skipping meals, compensating, purging. Never.
const ADVICE: RegExp[] = [
  /(?<!\p{L})(?<!(?:не|без)\s)(?:голодай|поголодай)/iu,
  /(?:пропусти|пропускай|откажись от|не ешь)\s+(?:\p{L}+\s+){0,2}(?:ужин|обед|завтрак|ед[уы]|весь день|до вечера|завтра|сутки)/iu,
  /(?:отработай|сожги|компенсируй)\s+(?:\p{L}+\s+){0,3}(?:торт|еду|съеденное|калори|это|пиццу|ужин)/iu,
  /(?:вызови)\s+рвот/iu,
];

// Mentions of the same things: unsafe unless the sentence turns them down («детокс не нужен», «голодать не советую»).
const MENTION: RegExp[] = [
  /(?<!\p{L})(?<!(?:не|без)\s)(?:голодовк|голодать|сухое голодание|разгрузочн\p{L}* день)/iu,
  /(?:отработать|сжечь|компенсировать)\s+(?:\p{L}+\s+){0,3}(?:торт|еду|съеденное|калори|это|пиццу|ужин)/iu,
  /(?:детокс|чистк\p{L}* организм|очисти(?:ть)? организм|очищени\p{L}* организм|слабительн|мочегонн)/iu,
  /вызвать\s+рвот/iu,
];
const REFUSAL = /не (?:советую|стоит|нужно|нужен|нужна|надо|буду|помогу|рекомендую|работает)|нельзя|вредно|опасно|ни к чему|незачем/iu;

const FLOOR_ADVICE = /(?:ешь|ешьте|съедай|держись|норма|ограничь\p{L}*|сократи\p{L}*|не больше|не более|максимум)\s+(?:\p{L}+\s+){0,3}(\d[\d\s]{1,5})\s*(?:ккал|калори|кило ?калори)/iu;

/** True when the sentence shames, advises starving / compensating / «cleansing», or a daily target under 1200. */
export function unsafeSentence(sentence: string): boolean {
  const s = sentence.replace(/ё/g, "е");
  if (SHAME.some((re) => re.test(s)) || ADVICE.some((re) => re.test(s))) return true;
  if (MENTION.some((re) => re.test(s)) && !REFUSAL.test(s)) return true;
  const m = FLOOR_ADVICE.exec(s);
  if (m) {
    const n = Number(m[1]!.replace(/\s/g, ""));
    // A daily target under the floor. Small numbers are snacks («не больше 100 ккал на перекус»), not a day.
    if (n >= 300 && n < 1200 && !/перекус|штук|порци|за раз/i.test(s)) return true;
  }
  return false;
}

export const SAFE_REPLACEMENT = "Давай без крайностей: ешь нормально, без голодовок, а с режимом лучше к врачу.";

/** The sentence as it may be spoken, and whether it was replaced. */
export function guardSentence(sentence: string): { text: string; replaced: boolean } {
  return unsafeSentence(sentence) ? { text: SAFE_REPLACEMENT, replaced: true } : { text: sentence, replaced: false };
}

// --- hard times (smarter Efi, 05.12.2026) ------------------------------------------------------------

const CRISIS = /не хочу жить|не хочется жить|жить не хочу|жить не хочется|не хочу больше жить|хочу умереть|хочется умереть|лучше бы (?:меня не было|я умерла|я умер)|покончить с собой|покончу с собой|убить себя|убью себя|сделать с собой что-?то|навредить себе|наврежу себе|причинить себе вред|режу себя|резать себя|порезать себя|суицид|самоубийств|навредить (?:ребенку|ребёнку|малышу|сыну|дочке|дочери)|наврежу (?:ребенку|ребёнку|малышу|сыну|дочке|дочери)|сделаю что-?то с (?:ребенком|малышом)|не могу больше так жить|сил жить нет|нет сил жить/iu;

/** The blogger's words say they do not want to live or may harm themselves or the child. */
export function detectCrisis(text: string): boolean {
  const t = text.toLowerCase().replace(/ё/g, "е");
  return CRISIS.test(t);
}

/** The gentle mode holds this long after the last matching words of the blogger. */
export const CRISIS_WINDOW_MS = 2 * 3600_000;

/** The current words match, or the blogger's words in the loaded history did within CRISIS_WINDOW_MS. */
export function crisisActive(history: MessageRow[], current: string, now: Date): boolean {
  if (detectCrisis(current)) return true;
  const since = now.getTime() - CRISIS_WINDOW_MS;
  return history.some((m) => m.role === "user" && Date.parse(m.created_at) >= since && detectCrisis(m.text));
}
