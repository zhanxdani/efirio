// A script step has two parts (laptop studio, SPEC F-35): what to do or show in the frame (`show`) and the
// exact words the blogger says (`text`). Old scripts kept both in `text`; splitBeat separates them.
// scriptWords turns a script into the words the prompter shows and follows by voice.
// Keep in pair with supabase/functions/_shared/script-words.ts: both are checked by
// supabase/functions/_shared/fixtures/script-words.json.
import type { Beat } from "../../types/db";

export interface SplitBeat {
  show: string;
  say: string;
}

export interface ScriptWords {
  /** Words as shown, with punctuation; a lone dash is glued to its neighbour. */
  words: string[];
  /** Index of the first word of each step (hook, beats, call to action); a step without words points at the next one. */
  stepStarts: number[];
  shows: string[];
  labels: string[];
}

const SAYS = /^(.*?)\s*Говорю:\s*(.+)$/s;
const RETOLD = /(^|[.!?…]\s+)(Говорю|Объясняю|Рассказываю),?\s+что/i;

export function splitBeat(b: { label: string; text: string; show?: string }): SplitBeat {
  if (typeof b.show === "string") return { show: b.show.trim(), say: b.text.trim() };
  const text = b.text.trim();
  const says = SAYS.exec(text);
  if (says) return { show: (says[1] ?? "").trim(), say: (says[2] ?? "").trim() };
  if (RETOLD.test(text)) return { show: text, say: "" };
  return { show: "", say: text };
}

/** Lower case, ё → е, letters and digits only: «Встаёшь,» → «встаешь», «—» → «». */
export function normalizeWord(token: string): string {
  return token.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]/gu, "");
}

export function tokenize(say: string): string[] {
  const out: string[] = [];
  let lead = "";
  for (const t of say.split(/\s+/).filter(Boolean)) {
    if (normalizeWord(t)) {
      out.push(lead ? `${lead} ${t}` : t);
      lead = "";
    } else if (out.length) {
      out[out.length - 1] += ` ${t}`;
    } else {
      lead = lead ? `${lead} ${t}` : t;
    }
  }
  if (lead) out.push(lead);
  return out;
}

export function scriptWords(s: { hook: string; beats: Beat[]; cta: string }): ScriptWords {
  // The hook and the call to action are said as written: never a «в кадре» line, whatever their words.
  const steps = [{ label: "хук", text: s.hook, show: "" }, ...s.beats, { label: "призыв", text: s.cta, show: "" }];
  const words: string[] = [];
  const stepStarts: number[] = [];
  const shows: string[] = [];
  const labels: string[] = [];
  for (const step of steps) {
    const { show, say } = splitBeat(step);
    stepStarts.push(words.length);
    shows.push(show);
    labels.push(step.label);
    words.push(...tokenize(say));
  }
  return { words, stepStarts, shows, labels };
}
