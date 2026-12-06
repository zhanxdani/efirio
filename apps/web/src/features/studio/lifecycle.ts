// The microphone of a prompter screen (the laptop studio, the phone recorder): changes are queued, so a pause and a
// start never overlap; each one reads the wanted state when it runs. While a queued change runs, the session's own
// status changes are the screen's doing, not an autopause.
import { session } from "../voice/controller";
import { useStudio } from "./store";

type StudioState = ReturnType<typeof useStudio.getState>;

let micQueue: Promise<void> = Promise.resolve();
let changing = 0;

export function queueMic(job: () => Promise<unknown> | unknown): void {
  micQueue = micQueue.then(async () => {
    changing++;
    try {
      await job();
    } finally {
      changing--;
    }
  }).catch(() => {});
}

/** Resolves once every change queued so far has run. */
export function micSettled(): Promise<void> {
  return micQueue;
}

export function isMicChanging(): boolean {
  return changing > 0;
}

/** The laptop studio: the microphone is on while the studio is open, its switch is on and the take is not paused. */
export const studioWantsMic = (s: StudioState): boolean => s.open && s.settings.mic && !s.paused;

export function syncMic(want: (s: StudioState) => boolean = studioWantsMic): void {
  queueMic(async () => {
    const on = want(useStudio.getState());
    if (on && !session.active) await session.start();
    else if (!on && session.active) await session.pause();
  });
}
