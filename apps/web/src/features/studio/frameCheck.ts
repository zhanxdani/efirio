// «Проверь кадр» (design §7): one frame of the laptop camera, cut to 9:16 and flipped as the mirror shows it, goes
// to app-actions frame_check; meanwhile the laptop listens to the room for ~2 s. The noise is also the prompter's
// «speaking» threshold (§4). Frames are not kept anywhere.
import { ApiError, frameCheckAction } from "../../shared/lib/api";
import { supabase } from "../../shared/lib/supabase";
import { captureFrame } from "../camera/camera";
import { micLevel } from "../voice/controller";
import { useStudio } from "./store";

/** «Тихо» below this microphone level. */
export const QUIET_LEVEL = 0.06;
export const NOISE_MS = 2000;
const NOISE_EVERY_MS = 100;
/** A camera just turned on is still finding its exposure: the first check waits this long for the frame. */
export const SETTLE_MS = 1000;

/** The mean microphone level over NOISE_MS; null when the microphone gave nothing (off or not listening yet). */
function measureNoise(): Promise<number | null> {
  return new Promise((resolve) => {
    const heard: number[] = [];
    let n = 0;
    const id = setInterval(() => {
      const l = micLevel();
      if (l > 0) heard.push(l);
      if (++n >= NOISE_MS / NOISE_EVERY_MS) {
        clearInterval(id);
        resolve(heard.length ? heard.reduce((a, b) => a + b, 0) / heard.length : null);
      }
    }, NOISE_EVERY_MS);
  });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let runs = 0;

/** One check: the answer goes to `check` as soon as it comes, the noise to `noise` after ~2 s. A newer check, a
 *  closed studio or a take already started makes the older one moot (a take started before the frame: no frame). */
export async function runFrameCheck(opts: { settle?: boolean } = {}): Promise<void> {
  const id = ++runs;
  const st = useStudio.getState();
  st.setCheck({ state: "running", result: null });
  const current = () => id === runs && useStudio.getState().open;

  const noise = (st.settings.mic && !st.micBlocked ? measureNoise() : Promise.resolve(null)).then((n) => {
    if (n !== null && current()) useStudio.getState().setNoise(n);
  });
  const check = (async () => {
    if (opts.settle) await sleep(SETTLE_MS);
    if (!current()) return;
    if (useStudio.getState().phase !== "check") {
      useStudio.getState().setCheck({ state: "idle", result: null });
      return;
    }
    try {
      const frame = await captureFrame({ aspect: 9 / 16, mirror: true });
      if (!frame) throw new ApiError("no_frame", "no camera frame", 0);
      const { data } = await supabase().auth.getSession();
      const result = await frameCheckAction(frame, data.session?.access_token ?? null);
      if (current()) useStudio.getState().setCheck({ state: "done", result });
    } catch (e) {
      const error = e instanceof ApiError && e.code === "rate_limited" ? "rate_limited" : "failed";
      if (current()) useStudio.getState().setCheck({ state: "failed", result: null, error });
    }
  })();
  await Promise.all([noise, check]);
}
