import { describe, expect, it } from "vitest";
// The same fixture as the server's script-words.test.ts: the two copies must split and count words alike.
import fixture from "../../../../../supabase/functions/_shared/fixtures/script-words.json";
import { normalizeWord, scriptWords, splitBeat, tokenize } from "./words";

describe("script words (a pair of supabase/functions/_shared/script-words.ts)", () => {
  it("splitBeat: old and new beats", () => {
    for (const c of fixture.split) expect(splitBeat(c.beat), c.beat.label).toEqual(c.expect);
  });

  it("scriptWords: words and step starts", () => {
    for (const c of fixture.words) {
      const w = scriptWords(c.script);
      expect(w.words).toEqual(c.expect.words);
      expect(w.stepStarts).toEqual(c.expect.stepStarts);
    }
  });

  it("normalizeWord", () => {
    expect(normalizeWord("Встаёшь,")).toBe("встаешь");
    expect(normalizeWord("—")).toBe("");
    expect(normalizeWord("30")).toBe("30");
  });

  it("tokenize glues dashes to a neighbouring word", () => {
    expect(tokenize("свет — мой")).toEqual(["свет —", "мой"]);
  });
});
