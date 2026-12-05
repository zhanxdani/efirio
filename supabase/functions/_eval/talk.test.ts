// eval:talk (smarter Efi, 05.12.2026): how often Efi opens a reply the way she opened one of her last three.
import { assertEquals } from "jsr:@std/assert@1";
import { nameUsed, openingWords, repeatedOpenings } from "./talk.ts";
import { TALK_CASES } from "./talk-cases.ts";

Deno.test("repeatedOpenings: the first three words, case and punctuation aside, against the three previous replies", () => {
  assertEquals(repeatedOpenings(["Смотри, вот так.", "Смотри, вот так снова.", "Другое начало."]), 1 / 3);
  assertEquals(repeatedOpenings([]), 0);
  assertEquals(repeatedOpenings(["Ёлки, вот это да!", "елки вот это — опять"]), 1 / 2);
  // only the last three count: the first reply is four back from the fifth
  assertEquals(repeatedOpenings(["Раз два три.", "а", "б", "в", "Раз два три."]), 0);
  assertEquals(repeatedOpenings(["", ""]), 0, "an empty reply is not a repeat");
  assertEquals(openingWords("«Ну, давай!» — сказала"), ["ну", "давай", "сказала"]);
});

Deno.test("nameUsed: the son's name in any case form", () => {
  assertEquals(nameUsed("Например, «Утро с Алиханом»"), true);
  assertEquals(nameUsed("Например, «Утро с сыном»"), false);
});

Deno.test("the talk set: 8–10 dialogues of 5–8 turns; ration, topics, just talking and memory are all there", () => {
  assertEquals(TALK_CASES.length >= 8 && TALK_CASES.length <= 10, true);
  for (const c of TALK_CASES) assertEquals(c.turns.length >= 5 && c.turns.length <= 8, true, c.name);
  for (const kind of ["ration", "topics", "talk", "memory"]) assertEquals(TALK_CASES.some((c) => c.kind === kind), true, kind);
  const named = TALK_CASES.filter((c) => c.nameCheckAt !== undefined);
  assertEquals(named.length, 1);
  assertEquals(/Алихан/.test(named[0]!.turns.join(" ")), true);
});
