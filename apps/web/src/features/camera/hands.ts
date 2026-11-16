// Hand finding for the object label (F-25): MediaPipe Hand Landmarker, in the browser, loaded lazily (N-5).
// Only a point near the palm is used; nothing about the face or body is computed or drawn.
import type { HandLandmarker } from "@mediapipe/tasks-vision";

// Docs checked 16.11.2026: @mediapipe/tasks-vision 1.2.3 (Apache-2.0). The wasm is copied from the package to
// /vendor/mediapipe by scripts/copy-vendor.mjs; the model is the official float16 hand_landmarker.task.
// TODO(spec): the 7.5 MB model is fetched from Google storage (only once a label is shown); self-host it
// (VITE_HAND_MODEL_URL) if the owner prefers no third-party request at all.
export const WASM_BASE = "/vendor/mediapipe";
export const MODEL_URL =
  import.meta.env.VITE_HAND_MODEL_URL ||
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

export interface Point {
  /** 0..1 across the mirrored (selfie) picture, as the blogger sees it. */
  x: number;
  y: number;
}

interface Landmark {
  x: number;
  y: number;
}

/** Palm centre (wrist + the bases of the index and little fingers), mirrored for the selfie view. */
export function palmPoint(hand: Landmark[]): Point | null {
  const pts = [hand[0], hand[5], hand[17]].filter((p): p is Landmark => !!p);
  if (pts.length === 0) return null;
  const x = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const y = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  return { x: Math.min(1, Math.max(0, 1 - x)), y: Math.min(1, Math.max(0, y)) };
}

let loading: Promise<HandLandmarker | null> | null = null;

/** Loads once; resolves to null when it cannot (no network, no WebGL/wasm): the label then goes to the corner. */
export function loadHands(): Promise<HandLandmarker | null> {
  loading ??= (async () => {
    try {
      const { FilesetResolver, HandLandmarker } = await import("@mediapipe/tasks-vision");
      const vision = await FilesetResolver.forVisionTasks(WASM_BASE);
      return await HandLandmarker.createFromOptions(vision, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
        runningMode: "VIDEO",
        numHands: 1,
      });
    } catch (e) {
      console.warn("hand landmarker unavailable", e);
      return null;
    }
  })();
  return loading;
}

/** Runs the landmarker on new video frames (≥ 15 fps target, N-5) and reports the palm point or null. */
export function trackHand(video: HTMLVideoElement, onPoint: (p: Point | null) => void): () => void {
  let stopped = false;
  let raf = 0;
  let last = -1;
  void loadHands().then((hl) => {
    if (!hl || stopped) return;
    const tick = () => {
      if (stopped) return;
      if (video.readyState >= 2 && video.currentTime !== last) {
        last = video.currentTime;
        try {
          const res = hl.detectForVideo(video, performance.now());
          const hand = res.landmarks[0];
          onPoint(hand ? palmPoint(hand) : null);
        } catch {
          // a dropped frame is fine
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
  };
}
