// The laptop studio (design §1–§7): one script read aloud with the prompter following the voice, takes counted
// on this device only. Opened from the shoot scene on a laptop; the voice session feeds it phrases and commands.
import { create } from "zustand";
import type { FrameCheck, ScriptCard, ScriptFull } from "../../types/db";
import { fetchScript, markShot, useContent } from "../content/store";
import {
  backStep,
  currentStep,
  initPrompter,
  isTakeOver,
  nextStep,
  nudge as nudgePace,
  realign,
  tick,
} from "./prompter";
import type { PrompterState } from "./prompter";
import { loadStudioSettings, saveStudioSettings } from "./settings";
import type { StudioSettings } from "./settings";
import { scriptWords } from "./words";
import type { ScriptWords } from "./words";

/** «ready»: the phone recorder is open and the take waits for the record button — the text stands at its first word
 *  and neither the voice nor the frame loop moves it (a rehearsal must not end a take or mark the script shot). */
export type StudioPhase = "check" | "prompt" | "done" | "ready";
export type StudioCommand = "next" | "back" | "stop" | "shot" | "again";

export interface TakeResult {
  take: number;
  totalMs: number;
  stepMs: number[];
}

export interface CheckState {
  state: "idle" | "running" | "done" | "failed";
  result: FrameCheck | null;
  /** Why it failed: the hourly limit, or anything else. */
  error?: "rate_limited" | "failed";
}

interface StudioState {
  open: boolean;
  phase: StudioPhase;
  settings: StudioSettings;
  script: ScriptFull | null;
  w: ScriptWords;
  p: PrompterState;
  paused: boolean;
  take: number;
  takeStartedAt: number;
  stepMs: number[];
  result: TakeResult | null;
  /** The last phrase mark handed out and the last one applied: late positions are dropped, and so are positions of
   *  phrases sent before a jump (a command, a key, a new take or script). */
  seq: number;
  lastSeq: number;
  check: CheckState;
  /** The noise level measured in «Проверь кадр» or at the start of the take (readLevel scale), for the threshold. */
  noise: number | null;
  /** The levels heard so far while no noise is measured, and for how long. */
  probe: { s: number; levels: number[] };
  /** The browser refused the microphone: the switch stays off. */
  micBlocked: boolean;
  /** check: false — straight on the prompter, without «Проверь кадр»; hold: true — the phone recorder's «ready». */
  openFor: (script: ScriptFull, now: number, opts?: { check?: boolean; hold?: boolean }) => void;
  close: () => void;
  setSetting: <K extends keyof StudioSettings>(k: K, v: StudioSettings[K]) => void;
  startTake: (now: number) => void;
  frame: (dt: number, level: number, now: number) => void;
  phraseMark: () => { seq: number; speakingS: number };
  applyPosition: (word: number, mark: { seq: number; speakingS: number }) => void;
  wordIndex: () => number;
  command: (name: StudioCommand, now: number) => void;
  togglePause: () => void;
  nudge: (dir: 1 | -1) => void;
  finishTake: (now: number) => void;
  againTake: (now: number) => void;
  /** A fresh take of the same number that waits for the record button (phone recorder). */
  holdTake: (now: number) => void;
  nextScript: () => Promise<void>;
  setCheck: (c: CheckState) => void;
  setNoise: (n: number) => void;
}

/** «Говорит»: the mic level over the noise with a margin (readLevel = min(1, rms × 6)). Tuned on the e2e phrase;
 *  the ceiling keeps normal speech moving the text in a loud room. */
export function speakThreshold(noise: number | null): number {
  return noise === null ? 0.15 : Math.min(0.35, Math.max(0.12, noise * 2));
}

/** The room's own level in what the microphone heard: its quiet tenth, so words said meanwhile do not raise it. */
export function noiseFloor(levels: number[]): number {
  const sorted = [...levels].sort((a, b) => a - b);
  return sorted[Math.floor(0.1 * (sorted.length - 1))] ?? 0;
}

/** Without «Проверь кадр» the noise is measured over the first seconds the take hears (design §4). */
export const NOISE_PROBE_S = 1.5;

const EMPTY_WORDS: ScriptWords = { words: [], stepStarts: [], shows: [], labels: [] };
const IDLE_CHECK: CheckState = { state: "idle", result: null };

const closed = {
  open: false,
  phase: "prompt" as StudioPhase,
  script: null,
  w: EMPTY_WORDS,
  p: initPrompter(1),
  paused: false,
  take: 0,
  takeStartedAt: 0,
  stepMs: [] as number[],
  result: null,
  seq: 0,
  lastSeq: 0,
  check: IDLE_CHECK,
  noise: null,
  probe: { s: 0, levels: [] as number[] },
  micBlocked: false,
};

/** A fresh take of the open script: the prompter at the first word. */
function freshTake(w: ScriptWords, mult: number, now: number) {
  return { p: initPrompter(mult), takeStartedAt: now, stepMs: w.stepStarts.map(() => 0), result: null, paused: false, phase: "prompt" as StudioPhase };
}

/** The first script of the day not shot yet (topics, then the others), other than the open one. */
export function nextScriptCard(currentId: number | null): ScriptCard | null {
  const t = useContent.getState().today;
  if (!t) return null;
  const cards = [...t.topics.map((x) => x.script).filter((c): c is ScriptCard => c !== null), ...t.extra];
  return cards.find((c) => c.status !== "shot" && c.id !== currentId) ?? null;
}

export const useStudio = create<StudioState>((set, get) => ({
  ...closed,
  settings: loadStudioSettings(),

  openFor: (script, now, opts) => {
    const w = scriptWords(script);
    const s = get().settings;
    const phase: StudioPhase = opts?.hold ? "ready" : (opts?.check ?? s.camera) ? "check" : "prompt";
    set({ ...closed, open: true, script, w, take: 1, ...freshTake(w, s.mult, now), phase });
  },

  close: () => set({ ...closed }),

  setSetting: (k, v) => {
    const settings = { ...get().settings, [k]: v };
    saveStudioSettings(settings);
    set({ settings });
  },

  startTake: (now) => {
    const { w, settings, seq } = get();
    set({ ...freshTake(w, settings.mult, now), lastSeq: seq });
  },

  frame: (dt, level, now) => {
    const st = get();
    if (!st.open || st.phase !== "prompt" || st.paused || dt <= 0) return;
    const steps = st.w.stepStarts;
    const total = st.w.words.length;
    // With the mic off the words go by themselves; at the end they stand, so the take ends after 2 s.
    const speaking = st.settings.mic ? level >= speakThreshold(st.noise) : st.p.word < total;
    const p = tick(st.p, dt, speaking, steps, total);
    const stepMs = st.stepMs.slice();
    const k = currentStep(st.p, steps);
    stepMs[k] = (stepMs[k] ?? 0) + dt * 1000;
    set({ p, stepMs });
    if (st.noise === null && st.settings.mic && level > 0) {
      const probe = { s: st.probe.s + dt, levels: [...st.probe.levels, level] };
      if (probe.s >= NOISE_PROBE_S) set({ noise: noiseFloor(probe.levels), probe: { s: 0, levels: [] } });
      else set({ probe });
    }
    if (isTakeOver(p, total)) get().finishTake(now);
  },

  phraseMark: () => {
    const seq = get().seq + 1;
    set({ seq });
    return { seq, speakingS: get().p.speakingS };
  },

  applyPosition: (word, mark) => {
    const st = get();
    if (mark.seq <= st.lastSeq) return;
    set({ lastSeq: mark.seq });
    if (!st.open || st.phase !== "prompt" || st.paused) return;
    set({ p: realign(st.p, word, mark, st.w.stepStarts, st.w.words.length) });
  },

  wordIndex: () => get().p.word,

  command: (name, now) => {
    const st = get();
    if (!st.open) return;
    if (st.phase === "done") {
      if (name === "again") st.againTake(now);
      else if (name === "next") void st.nextScript();
      return;
    }
    if (st.phase !== "prompt") return;
    set({ lastSeq: st.seq }); // a jump: what was said before it no longer places the text
    const steps = st.w.stepStarts;
    const total = st.w.words.length;
    switch (name) {
      case "next":
        if (st.paused) set({ paused: false });
        else if (currentStep(st.p, steps) >= steps.length - 1) st.finishTake(now); // → on the last step: the take is done
        else set({ p: nextStep(st.p, steps, total) });
        return;
      case "back":
        set({ p: backStep(st.p, steps, total) });
        return;
      case "stop":
        set({ paused: true });
        return;
      case "shot":
        st.finishTake(now);
        return;
      case "again":
        st.againTake(now);
        return;
    }
  },

  togglePause: () => {
    if (get().phase === "prompt") set({ paused: !get().paused });
  },

  nudge: (dir) => {
    const st = get();
    const r = nudgePace(st.p, st.settings.mult, dir);
    const settings = { ...st.settings, mult: r.mult };
    saveStudioSettings(settings);
    set({ p: r.s, settings });
  },

  finishTake: (now) => {
    const st = get();
    if (!st.script || st.phase === "done") return;
    set({ phase: "done", paused: false, result: { take: st.take, totalMs: Math.max(0, now - st.takeStartedAt), stepMs: st.stepMs.slice() } });
    if (st.script.status !== "shot") {
      set({ script: { ...st.script, status: "shot" } });
      void markShot(st.script.id).catch(() => {});
    }
  },

  againTake: (now) => {
    const st = get();
    if (!st.script) return;
    set({ take: st.take + 1, ...freshTake(st.w, st.settings.mult, now), lastSeq: st.seq });
  },

  holdTake: (now) => {
    const { w, settings, seq } = get();
    set({ ...freshTake(w, settings.mult, now), phase: "ready", lastSeq: seq });
  },

  nextScript: async () => {
    const st = get();
    const next = nextScriptCard(st.script?.id ?? null);
    if (!next) return;
    const full = await fetchScript(next.id).catch(() => null);
    if (!full || !get().open) return;
    const w = scriptWords(full);
    useContent.getState().setScript(full);
    set({ script: full, w, take: 1, lastSeq: get().seq, ...freshTake(w, get().settings.mult, Date.now()) });
  },

  setCheck: (check) => set({ check }),
  setNoise: (noise) => set({ noise }),
}));
