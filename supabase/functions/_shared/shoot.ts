// The teleprompter by voice (SPEC F-42, F-43). In mode=shoot the server looks for the place in the script the
// blogger is reading (alignPhrase, laptop studio) and, only when the phrase is not reading, for a command.
import { normalizeWord, tokenize } from "./script-words.ts";

export type ShootCommand = "next" | "back" | "stop" | "shot" | "again";

const RULES: [ShootCommand, RegExp][] = [
  // «снято» first: «снято, дальше» and «снято, ещё дубль» mean the take is done.
  ["shot", /(^|[^а-яё])(снято|снял[аи]?|готово)([^а-яё]|$)/],
  ["again", /(^|[^а-яё])(заново|еще дубль|сначала)([^а-яё]|$)/],
  ["back", /(^|[^а-яё])(назад|предыдущ\S*|верни\S*|вернись)([^а-яё]|$)/],
  ["next", /(^|[^а-яё])(дальше|далее|следующ\S*|вперёд|вперед|поехали)([^а-яё]|$)/],
  ["stop", /(^|[^а-яё])(стоп|хватит|выход|закончи\S*|останови\S*)([^а-яё]|$)/],
];

/** The command in a short phrase, or null. Long phrases are the video's own speech, not commands. */
export function matchCommand(text: string): ShootCommand | null {
  const t = text.toLowerCase().replace(/ё/g, "е").trim();
  if ([...t].length > 40) return null;
  for (const [cmd, re] of RULES) if (re.test(t)) return cmd;
  return null;
}

// --- alignment ---------------------------------------------------------------------------------------

/** The window of the script a phrase is looked for in, around the current word. */
export const ALIGN_BEHIND = 30;
export const ALIGN_AHEAD = 60;

const NUMBERS: Record<string, string[]> = {
  "0": ["ноль", "нуль"],
  "1": ["один", "одна", "одно", "одну", "одного"],
  "2": ["два", "две", "двух"],
  "3": ["три", "трех"],
  "4": ["четыре", "четырех"],
  "5": ["пять", "пяти"],
  "6": ["шесть", "шести"],
  "7": ["семь", "семи"],
  "8": ["восемь", "восьми"],
  "9": ["девять", "девяти"],
  "10": ["десять", "десяти"],
  "11": ["одиннадцать"],
  "12": ["двенадцать"],
  "13": ["тринадцать"],
  "14": ["четырнадцать"],
  "15": ["пятнадцать"],
  "16": ["шестнадцать"],
  "17": ["семнадцать"],
  "18": ["восемнадцать"],
  "19": ["девятнадцать"],
  "20": ["двадцать"],
  "30": ["тридцать"],
  "40": ["сорок", "сорока"],
  "50": ["пятьдесят"],
  "60": ["шестьдесят"],
  "70": ["семьдесят"],
  "80": ["восемьдесят"],
  "90": ["девяносто"],
  "100": ["сто", "ста"],
};

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** Levenshtein distance up to 2 (enough to tell 0, 1 or more). */
function closeEnough(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length]! <= 1;
}

/** Same word as said: equal, or the same stem (an ending changed), or one letter off, or a figure said in words. */
function sameWord(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const shorter = Math.min(a.length, b.length);
  if (shorter >= 4 && commonPrefix(a, b) >= Math.min(5, shorter)) return true;
  if (shorter >= 5 && closeEnough(a, b)) return true;
  const said = NUMBERS[a] ? { n: a, w: b } : NUMBERS[b] ? { n: b, w: a } : null;
  return said !== null && NUMBERS[said.n]!.some((f) => f !== said.w && sameWord(f, said.w));
}

/**
 * Where the blogger is in the script after saying `heard`: the index of the word after the last matched one,
 * or null when the phrase is not reading (other speech, one word, nothing matched well enough).
 * `words` are the script's words already normalized; `pos` is the word the prompter is at now.
 */
export function alignPhrase(words: string[], heard: string, pos: number): number | null {
  const phrase = tokenize(heard).map(normalizeWord).filter(Boolean);
  if (phrase.length < 2 || words.length === 0) return null;
  const lo = Math.max(0, Math.min(words.length, pos) - ALIGN_BEHIND);
  const hi = Math.min(words.length, Math.max(0, pos) + ALIGN_AHEAD);
  const win = words.slice(lo, hi);
  const m = phrase.length;
  const k = win.length;
  // Longest common subsequence of the phrase and the window; best[j] = longest one whose last match is win[j-1].
  const L: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(k + 1).fill(0));
  const best = new Array<number>(k + 1).fill(0);
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= k; j++) {
      if (sameWord(phrase[i - 1]!, win[j - 1]!)) {
        L[i]![j] = L[i - 1]![j - 1]! + 1;
        best[j] = Math.max(best[j]!, L[i]![j]!);
      } else {
        L[i]![j] = Math.max(L[i - 1]![j]!, L[i]![j - 1]!);
      }
    }
  }
  let count = 0;
  let end = -1;
  for (let j = 1; j <= k; j++) {
    const c = best[j]!;
    if (c === 0) continue;
    const e = lo + j;
    if (c > count || (c === count && better(e, end, pos))) {
      count = c;
      end = e;
    }
  }
  if (count < Math.min(3, m) || count * 2 < m) return null;
  return end;
}

/** Of two equally good ends: one at or after the current word first, then the nearer one, then the later one. */
function better(e: number, current: number, pos: number): boolean {
  const ahead = (x: number) => (x >= pos ? 0 : 1);
  if (ahead(e) !== ahead(current)) return ahead(e) < ahead(current);
  const d = Math.abs(e - pos) - Math.abs(current - pos);
  return d !== 0 ? d < 0 : e > current;
}
