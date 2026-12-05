import { describe, expect, it } from "vitest";
import {
  backStep,
  currentStep,
  END_SILENCE_S,
  heldStep,
  initPrompter,
  isTakeOver,
  nextStep,
  nudge,
  realign,
  tick,
} from "./prompter";
import type { PrompterState } from "./prompter";

// The prototype's script: steps start at 0, 11, 19, 27, 36; 43 words in all.
const STEPS = [0, 11, 19, 27, 36];
const TOTAL = 43;
const at = (word: number, over: Partial<PrompterState> = {}): PrompterState => ({ ...initPrompter(1), word, ...over });
/** Runs the prompter in small frames, as requestAnimationFrame does. */
function run(s: PrompterState, seconds: number, speaking: boolean, steps = STEPS, total = TOTAL): PrompterState {
  const dt = 0.05;
  for (let t = 0; t < seconds - 1e-9; t += dt) s = tick(s, Math.min(dt, seconds - t), speaking, steps, total);
  return s;
}

describe("prompter: the text follows the voice (design §4)", () => {
  it("starts at 2.6 words a second, times the remembered multiplier", () => {
    expect(initPrompter(1).pace).toBe(2.6);
    expect(initPrompter(1.5).pace).toBeCloseTo(3.9);
  });

  it("moves while speaking and 0.35 s after, then stands", () => {
    let s = run(initPrompter(1), 1, true);
    expect(s.word).toBe(2);
    s = run(s, 0.3, false);
    expect(s.word).toBe(3); // still moving in the hangover
    const after = run(s, 0.1, false);
    const later = run(after, 1, false);
    expect(later.word).toBe(after.word);
    expect(later.acc).toBe(after.acc);
    expect(later.speakingS).toBe(after.speakingS);
  });

  it("does not move on silence from the start", () => {
    expect(run(initPrompter(1), 2, false).word).toBe(0);
  });

  it("realign puts the text on the server's word plus what was said since the phrase", () => {
    const s = realign(at(12, { speakingS: 6 }), 16, { speakingS: 5 }, STEPS, TOTAL);
    expect(s.word).toBe(18);
    expect(s.acc).toBe(0);
  });

  it("realign tunes the pace from the words read between two alignments, smoothed and bounded", () => {
    const s = realign(at(20, { speakingS: 8, anchor: { word: 10, speakingS: 4 } }), 22, { speakingS: 8 }, STEPS, TOTAL);
    expect(s.pace).toBeCloseTo(0.7 * 2.6 + 0.3 * 3);
    // under 3 words or under 1.5 s: no measurement
    expect(realign(at(12, { speakingS: 8, anchor: { word: 10, speakingS: 4 } }), 12, { speakingS: 8 }, STEPS, TOTAL).pace).toBe(2.6);
    expect(realign(at(20, { speakingS: 5, anchor: { word: 10, speakingS: 4 } }), 20, { speakingS: 5 }, STEPS, TOTAL).pace).toBe(2.6);
    // always within 1.5..4.5
    expect(realign(at(40, { speakingS: 2, anchor: { word: 0, speakingS: 0 } }), 40, { speakingS: 2 }, STEPS, TOTAL).pace).toBe(4.5);
    const slow = realign(at(3, { pace: 1.6, speakingS: 30, anchor: { word: 0, speakingS: 0 } }), 3, { speakingS: 30 }, STEPS, TOTAL);
    expect(slow.pace).toBe(1.5);
    // the first alignment only sets the anchor
    expect(realign(at(5), 5, { speakingS: 0 }, STEPS, TOTAL).anchor).toEqual({ word: 5, speakingS: 0 });
  });

  it("↑/↓ change the pace by 10 %, the multiplier stays within 0.7..1.5", () => {
    const up = nudge(initPrompter(1), 1, 1);
    expect(up.mult).toBe(1.1);
    expect(up.s.pace).toBeCloseTo(2.86);
    let m = 1;
    let s = initPrompter(1);
    for (let i = 0; i < 10; i++) ({ s, mult: m } = nudge(s, m, 1));
    expect(m).toBe(1.5);
    for (let i = 0; i < 20; i++) ({ s, mult: m } = nudge(s, m, -1));
    expect(m).toBeGreaterThanOrEqual(0.7);
    expect(m).toBeCloseTo(0.7, 1);
  });

  it("back: to the start of the step, or of the previous one within its first three words", () => {
    expect(backStep(at(14), STEPS, TOTAL).word).toBe(11);
    expect(backStep(at(12), STEPS, TOTAL).word).toBe(0);
    expect(backStep(at(2), STEPS, TOTAL).word).toBe(0);
  });

  it("next: to the start of the next step, past the last one to the end", () => {
    expect(nextStep(at(12), STEPS, TOTAL).word).toBe(19);
    expect(nextStep(at(40), STEPS, TOTAL).word).toBe(TOTAL);
    expect(currentStep(at(12), STEPS)).toBe(1);
  });
});

describe("prompter: a step without words waits for «дальше»", () => {
  const steps = [0, 4, 4, 9];
  const total = 12;

  it("stands at the step, «дальше» lets it go on, alignment past it releases it", () => {
    let s = run(initPrompter(1), 5, true, steps, total);
    expect(s.word).toBe(4);
    expect(heldStep(s, steps)).toBe(1);
    expect(currentStep(s, steps)).toBe(1);
    s = nextStep(s, steps, total);
    expect(s.word).toBe(4);
    expect(heldStep(s, steps)).toBe(-1);
    expect(currentStep(s, steps)).toBe(2);
    expect(run(s, 1, true, steps, total).word).toBe(6);
    expect(backStep(s, steps, total).word).toBe(4);
    expect(currentStep(backStep(s, steps, total), steps)).toBe(1);

    const held = run(initPrompter(1), 5, true, steps, total);
    const aligned = realign(held, 6, { speakingS: held.speakingS }, steps, total);
    expect(aligned.word).toBe(6);
    expect(heldStep(aligned, steps)).toBe(-1);
  });

  it("a script of silent beats stands at each of them, then reads the call to action", () => {
    const silent = [0, 5, 5, 5, 5];
    let s = run(initPrompter(1), 5, true, silent, 9);
    expect([s.word, heldStep(s, silent)]).toEqual([5, 1]);
    s = nextStep(s, silent, 9);
    expect([s.word, heldStep(s, silent)]).toEqual([5, 2]);
    s = run(s, 2, true, silent, 9);
    expect(s.word).toBe(5);
    s = nextStep(s, silent, 9);
    expect(heldStep(s, silent)).toBe(3);
    s = nextStep(s, silent, 9);
    expect([heldStep(s, silent), currentStep(s, silent)]).toEqual([-1, 4]);
    expect(run(s, 1, true, silent, 9).word).toBe(7);
  });
});

describe("prompter: the end of the take", () => {
  it("all words read and 2 s of silence", () => {
    expect(isTakeOver(at(TOTAL, { quietS: END_SILENCE_S }), TOTAL)).toBe(true);
    expect(isTakeOver(at(TOTAL - 1, { quietS: 5 }), TOTAL)).toBe(false);
    expect(isTakeOver(at(TOTAL, { quietS: 1.9 }), TOTAL)).toBe(false);
    const done = run(at(TOTAL - 1), 0.5, true);
    expect(done.word).toBe(TOTAL);
    expect(isTakeOver(run(done, 2.1, false), TOTAL)).toBe(true);
  });
});
