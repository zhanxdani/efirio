// The studio's frame loop (design §4): every animation frame the prompter hears the microphone level and moves.
// One clock for the whole store: Date.now(); dt comes from the frame time and is capped, so a background tab
// coming back does not jump the text.
import { useEffect } from "react";
import { micLevel } from "../voice/controller";
import { useStudio } from "./store";

export const MAX_FRAME_S = 0.1;

export function useStudioLoop(): void {
  useEffect(() => {
    let raf = 0;
    let last: number | null = null;
    const step = (t: number) => {
      const dt = last === null ? 0 : Math.min(MAX_FRAME_S, Math.max(0, (t - last) / 1000));
      last = t;
      if (dt > 0) useStudio.getState().frame(dt, micLevel(), Date.now());
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);
}
