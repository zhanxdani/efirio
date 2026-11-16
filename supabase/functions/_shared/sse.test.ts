import { assertEquals } from "jsr:@std/assert@1";
import { SentenceSplitter, sseEvent } from "./sse.ts";

const collect = (chunks: string[]) => {
  const s = new SentenceSplitter();
  const out: string[] = [];
  for (const c of chunks) out.push(...s.push(c));
  out.push(...s.flush());
  return out;
};

Deno.test("sseEvent format", () => {
  assertEquals(new TextDecoder().decode(sseEvent("say", { seq: 0, text: "привет" })), 'event: say\ndata: {"seq":0,"text":"привет"}\n\n');
});

Deno.test("splits on sentence ends once whitespace follows", () => {
  assertEquals(collect(["Открыла рацион. Он пока ", "пустой, заполни профиль."]), ["Открыла рацион.", "Он пока пустой, заполни профиль."]);
});

Deno.test("a short sentence is merged with the next one (min 12 chars)", () => {
  assertEquals(collect(["Да. Конечно, сейчас покажу тебе рацион."]), ["Да. Конечно, сейчас покажу тебе рацион."]);
});

Deno.test("decimals are not boundaries", () => {
  assertEquals(collect(["Вес 68.4 килограмма, это хорошо. Дальше."]), ["Вес 68.4 килограмма, это хорошо.", "Дальше."]);
});

Deno.test("question, exclamation and ellipsis end sentences", () => {
  assertEquals(collect(["Что показать тебе сейчас? Рацион или темы… Выбирай сама"]), ["Что показать тебе сейчас?", "Рацион или темы…", "Выбирай сама"]);
});

Deno.test("a boundary split across chunks is found", () => {
  assertEquals(collect(["Это первое длинное предложение.", " А это второе предложение."]), ["Это первое длинное предложение.", "А это второе предложение."]);
});

Deno.test("flush returns the tail; empty input returns nothing", () => {
  assertEquals(collect(["Без точки в конце"]), ["Без точки в конце"]);
  assertEquals(collect([]), []);
  assertEquals(collect(["   "]), []);
});

Deno.test("the first piece may end at a clause boundary once it is 20+ characters; later ones only at sentence ends", () => {
  const s = new SentenceSplitter(12, 20);
  assertEquals(s.push("Открыла рацион на сегодня, он пока пустой, "), ["Открыла рацион на сегодня,"]);
  assertEquals(s.push("заполни профиль, и я посчитаю норму. Потом "), ["он пока пустой, заполни профиль, и я посчитаю норму."]);
  assertEquals(s.flush(), ["Потом"]);
});

Deno.test("a short first clause is not cut: «Привет, Айгерим.» stays whole", () => {
  const s = new SentenceSplitter(12, 20);
  assertEquals(s.push("Привет, Айгерим. Как дела? "), ["Привет, Айгерим."]);
  assertEquals(s.flush(), ["Как дела?"]);
});

Deno.test("decimals with a comma are not clause boundaries", () => {
  const s = new SentenceSplitter(12, 20);
  assertEquals(s.push("Сегодня ты весишь 68,4 килограмма. "), ["Сегодня ты весишь 68,4 килограмма."]);
});
