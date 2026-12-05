import { assertEquals } from "jsr:@std/assert@1";
import fixture from "./fixtures/script-words.json" with { type: "json" };
import { alignPhrase, matchCommand } from "./shoot.ts";
import { normalizeWord, scriptWords } from "./script-words.ts";

// The prototype's script: 43 words, steps start at 0, 11, 19, 27, 36.
const W = scriptWords(fixture.words[0]!.script).words.map(normalizeWord);

Deno.test("alignPhrase follows the reading: the word after the last matched one", () => {
  assertEquals(W.length, 43);
  assertEquals(alignPhrase(W, "ставлю чайник и открываю шторы", 11), 16);
  assertEquals(alignPhrase(W, "ставлю чайничек и открываю штору", 11), 16); // an ending and one letter
  assertEquals(alignPhrase(W, "пять минут на растяжку пока малыш", 11), 25); // a sentence skipped
  assertEquals(alignPhrase(W, "свет мой будильник", 27), 19); // went back
});

Deno.test("alignPhrase: other speech, single words and an empty script do not move the text", () => {
  assertEquals(alignPhrase(W, "ой подожди секунду", 11), null);
  assertEquals(alignPhrase(W, "дальше", 11), null); // one word is not reading
  assertEquals(alignPhrase([], "ставлю чайник", 0), null);
});

Deno.test("alignPhrase: short words scattered over the script are not reading; a command in such a phrase still works", () => {
  // one- to three-letter words fit anywhere: «я», «не», «и», «вот» alone never move the text
  assertEquals(alignPhrase(W, "я не", 3), null);
  assertEquals(alignPhrase(W, "ну вот и я не знаю", 0), null);
  assertEquals(alignPhrase(W, "и на и не", 20), null);
  assertEquals(alignPhrase(W, "вот и я в шоке стоп", 0), null);
  assertEquals(matchCommand("вот и я в шоке стоп"), "stop");
  assertEquals(alignPhrase(W, "ой назад вот я и не", 20), null);
  assertEquals(matchCommand("ой назад вот я и не"), "back");
  // reading with a content word still follows
  assertEquals(alignPhrase(W, "малыш ещё спит", 20), 27);
  assertEquals(alignPhrase(W, "кофе и план", 27), 30);
});

Deno.test("alignPhrase: numbers in figures match numbers in words; the window is pos-30..pos+60", () => {
  const short = ["мое", "утро", "за", "30", "секунд"];
  assertEquals(alignPhrase(short, "моё утро за тридцать секунд", 0), 5);
  const far = [...Array<string>(80).fill("ля"), "напиши", "в", "комментариях"];
  assertEquals(alignPhrase(far, "напиши в комментариях", 0), null);
});

Deno.test("«заново», «ещё дубль», «сначала» start the take again; «снято» still wins", () => {
  assertEquals(matchCommand("заново"), "again");
  assertEquals(matchCommand("ещё дубль"), "again");
  assertEquals(matchCommand("Сначала"), "again");
  assertEquals(matchCommand("снято, ещё дубль"), "shot");
});
