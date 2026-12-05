import { assertEquals } from "jsr:@std/assert@1";
import fixture from "./fixtures/script-words.json" with { type: "json" };
import { normalizeWord, scriptWords, splitBeat, tokenize } from "./script-words.ts";

Deno.test("splitBeat: old and new beats", () => {
  for (const c of fixture.split) assertEquals(splitBeat(c.beat), c.expect, c.beat.label);
});

Deno.test("scriptWords: words and step starts", () => {
  for (const c of fixture.words) {
    const w = scriptWords(c.script);
    assertEquals(w.words, c.expect.words);
    assertEquals(w.stepStarts, c.expect.stepStarts);
    assertEquals(w.labels.length, c.expect.stepStarts.length);
    assertEquals(w.shows.length, c.expect.stepStarts.length);
  }
});

Deno.test("scriptWords: hook and call to action are steps with their own labels, shows come from the beats", () => {
  const w = scriptWords(fixture.words[1].script);
  assertEquals(w.labels, ["хук", "кадр 1", "нарезка", "кадр 2", "призыв"]);
  assertEquals(w.shows, ["", "", "Быстрая нарезка", "", ""]);
});

Deno.test("normalizeWord", () => {
  assertEquals(normalizeWord("Встаёшь,"), "встаешь");
  assertEquals(normalizeWord("—"), "");
  assertEquals(normalizeWord("30"), "30");
});

Deno.test("tokenize glues dashes and dots to a neighbouring word", () => {
  assertEquals(tokenize("свет — мой"), ["свет —", "мой"]);
  assertEquals(tokenize("— Привет, друг"), ["— Привет,", "друг"]);
  assertEquals(tokenize("  "), []);
});
