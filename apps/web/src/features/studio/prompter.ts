// The studio prompter (laptop studio, design §4–§5): the text moves at a pace while the blogger speaks, stands
// 0.35 s after they stop, is put right on every alignment from the server (`position`), and waits at a step
// without words until «дальше». Pure functions over one state; the store and the loop call them.

export const START_PACE = 2.6;
export const MIN_PACE = 1.5;
export const MAX_PACE = 4.5;
export const HANGOVER_S = 0.35;
export const END_SILENCE_S = 2;
export const NUDGE = 1.1;
export const MIN_MULT = 0.7;
export const MAX_MULT = 1.5;
/** «назад» within the first words of a step goes to the start of the previous one. */
export const BACK_GRACE_WORDS = 3;
/** A pace is measured only over this much reading. */
const MEASURE_WORDS = 3;
const MEASURE_S = 1.5;
const SMOOTH = 0.3;

export interface PrompterState {
  /** The word being read, 0..total (total: everything read). */
  word: number;
  /** Part of the next word already covered at the pace. */
  acc: number;
  /** Words a second. */
  pace: number;
  /** Seconds the text has moved by voice, since the take started. */
  speakingS: number;
  /** Seconds since the voice was last heard. */
  quietS: number;
  /** The last alignment, to measure the pace by the next one. */
  anchor: { word: number; speakingS: number } | null;
  /** Steps up to this index are passed: a step without words after it holds the text. */
  clearedStep: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round3 = (v: number) => Math.round(v * 1000) / 1000;

export function initPrompter(mult: number): PrompterState {
  return {
    word: 0,
    acc: 0,
    pace: clamp(START_PACE * mult, MIN_PACE, MAX_PACE),
    speakingS: 0,
    quietS: HANGOVER_S,
    anchor: null,
    clearedStep: -1,
  };
}

const silentStep = (steps: number[], k: number) => k + 1 < steps.length && steps[k] === steps[k + 1];

/** The first step without words not yet passed, or -1. */
function holdAt(s: PrompterState, steps: number[]): number {
  for (let k = s.clearedStep + 1; k < steps.length; k++) if (silentStep(steps, k)) return k;
  return -1;
}

/** The step without words the text stands at, waiting for «дальше»; -1 when it does not stand. */
export function heldStep(s: PrompterState, steps: number[]): number {
  const k = holdAt(s, steps);
  return k >= 0 && steps[k] === s.word ? k : -1;
}

/** The step shown as current: the held one, or the last step that starts at or before the word. */
export function currentStep(s: PrompterState, steps: number[]): number {
  const held = heldStep(s, steps);
  if (held >= 0) return held;
  let k = 0;
  for (let i = 0; i < steps.length; i++) if ((steps[i] ?? 0) <= s.word) k = i;
  return k;
}

/** The farthest word the text may reach now: the next step without words, or the end. */
function limitOf(s: PrompterState, steps: number[], total: number): number {
  const k = holdAt(s, steps);
  return k >= 0 ? Math.min(total, steps[k] ?? total) : total;
}

export function tick(s: PrompterState, dt: number, speaking: boolean, steps: number[], total: number): PrompterState {
  const moving = speaking ? dt : Math.max(0, Math.min(dt, HANGOVER_S - s.quietS));
  const quietS = speaking ? 0 : s.quietS + dt;
  if (moving <= 0) return { ...s, quietS };
  const limit = limitOf(s, steps, total);
  let word = s.word;
  let acc = s.acc + moving * s.pace;
  const whole = Math.floor(acc);
  if (word + whole >= limit) {
    word = Math.max(word, limit);
    acc = 0;
  } else {
    word += whole;
    acc -= whole;
  }
  return { ...s, word, acc, quietS, speakingS: s.speakingS + moving };
}

/** Index of the last step that starts before `word` (-1 if none): steps up to it are passed. */
function passedBefore(steps: number[], word: number): number {
  let k = -1;
  for (let i = 0; i < steps.length; i++) if ((steps[i] ?? 0) < word) k = i;
  return k;
}

/**
 * Puts the text on the word the server found (`word`: after the last matched one) plus what was said since the
 * phrase ended (`mark.speakingS`), and tunes the pace by the reading since the previous alignment.
 */
export function realign(s: PrompterState, word: number, mark: { speakingS: number }, steps: number[], total: number): PrompterState {
  const base = clamp(word, 0, total);
  let pace = s.pace;
  let anchor: PrompterState["anchor"] = { word: base, speakingS: mark.speakingS };
  if (s.anchor) {
    const dw = base - s.anchor.word;
    const dt = mark.speakingS - s.anchor.speakingS;
    if (dw >= MEASURE_WORDS && dt >= MEASURE_S) pace = clamp((1 - SMOOTH) * s.pace + SMOOTH * (dw / dt), MIN_PACE, MAX_PACE);
    else if (dw >= 0) anchor = s.anchor; // too little to measure: keep counting from the old anchor
  }
  // Words said since the phrase, at the pace, up to the next step without words after the server's word.
  const atBase: PrompterState = { ...s, word: base, clearedStep: passedBefore(steps, base) };
  const limit = limitOf(atBase, steps, total);
  const since = Math.max(0, s.speakingS - mark.speakingS);
  const next = Math.min(limit, base + Math.floor(since * pace));
  return { ...s, word: next, acc: 0, pace, anchor, clearedStep: passedBefore(steps, next) };
}

export function nudge(s: PrompterState, mult: number, dir: 1 | -1): { s: PrompterState; mult: number } {
  const next = clamp(round3(dir === 1 ? mult * NUDGE : mult / NUDGE), MIN_MULT, MAX_MULT);
  return { s: { ...s, pace: clamp(s.pace * (next / mult), MIN_PACE, MAX_PACE) }, mult: next };
}

export function goToStep(s: PrompterState, k: number, steps: number[], total: number): PrompterState {
  if (k >= steps.length) return { ...s, word: total, acc: 0, anchor: null, clearedStep: steps.length - 1 };
  const i = Math.max(0, k);
  return { ...s, word: steps[i] ?? 0, acc: 0, anchor: null, clearedStep: i - 1 };
}

export function nextStep(s: PrompterState, steps: number[], total: number): PrompterState {
  return goToStep(s, currentStep(s, steps) + 1, steps, total);
}

export function backStep(s: PrompterState, steps: number[], total: number): PrompterState {
  const k = currentStep(s, steps);
  const into = s.word - (steps[k] ?? 0);
  return goToStep(s, into < BACK_GRACE_WORDS ? k - 1 : k, steps, total);
}

export function isTakeOver(s: PrompterState, total: number): boolean {
  return s.word >= total && s.quietS >= END_SILENCE_S;
}
