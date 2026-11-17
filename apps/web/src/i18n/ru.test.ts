import { describe, expect, it } from "vitest";
import ru from "./ru.json";

type Tree = { [k: string]: string | Tree };

function has(tree: Tree, key: string): boolean {
  let node: string | Tree | undefined = tree;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return false;
    node = node[part];
  }
  return typeof node === "string";
}

// Every source file as text (Vite's raw import), tests excluded.
const sources = import.meta.glob(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;

describe("i18n (SPEC N-6)", () => {
  it("every literal t(\"…\") key exists in ru.json", () => {
    const missing: string[] = [];
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    for (const [file, text] of Object.entries(sources)) {
      for (const m of text.matchAll(/\bt\(\s*"([a-z_]+(?:\.[a-z_]+)+)"/g)) {
        // i18next plurals: a key used with {count} lives as key_one / key_few / key_many / key_other
        const plural = ["_one", "_few", "_many", "_other"].every((suf) => has(ru as Tree, `${m[1]}${suf}`));
        if (!has(ru as Tree, m[1]!) && !plural) missing.push(`${m[1]} (${file})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("every scene has a title and an empty state", () => {
    for (const s of ["today", "camera", "ration", "research", "scripts", "script", "locations", "shoot"]) {
      expect(has(ru as Tree, `scene.${s}.title`), s).toBe(true);
      expect(has(ru as Tree, `scene.${s}.empty`), s).toBe(true);
    }
  });

  it("all wave states and accents have words", () => {
    for (const s of ["idle", "listening", "thinking", "speaking", "paused", "shoot", "limit", "error"]) expect(has(ru as Tree, `voice.${s}`)).toBe(true);
    for (const a of ["lime", "cobalt", "violet", "emerald", "fuchsia", "powder"]) expect(has(ru as Tree, `accent.${a}`)).toBe(true);
  });

  it("no exclamation marks in UI texts (SPEC §11.1)", () => {
    expect(JSON.stringify(ru)).not.toContain("!");
  });
});
