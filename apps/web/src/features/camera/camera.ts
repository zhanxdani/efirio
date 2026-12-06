// Camera (SPEC §4.5): the stream, the "camera on" state, the current frame for each turn (F-24) and the object
// label from tag_object (F-25). Frames are only ever held in memory for one request: nothing is stored.
import { create } from "zustand";

export const FRAME_LONG_SIDE = 768;
export const FRAME_QUALITY = 0.7;
export const FRAME_MAX_BYTES = 150_000;
/** How long a label stays in the viewfinder without a new turn. */
export const TAG_MS = 10_000;

export type CameraError = "denied" | "unavailable";
/** Front (the blogger) or rear (pocket Efi: the room, the plate). */
export type Facing = "user" | "environment";

interface CameraState {
  on: boolean;
  facing: Facing;
  starting: boolean;
  error: CameraError | null;
  stream: MediaStream | null;
  tag: { label: string; key: number } | null;
  setTag: (label: string | null) => void;
}

let tagKey = 0;
let tagTimer: ReturnType<typeof setTimeout> | null = null;

export const useCamera = create<CameraState>((set) => ({
  on: false,
  facing: "user",
  starting: false,
  error: null,
  stream: null,
  tag: null,
  setTag: (label) => {
    if (tagTimer) clearTimeout(tagTimer);
    tagTimer = null;
    if (!label) return set({ tag: null });
    set({ tag: { label, key: ++tagKey } });
    tagTimer = setTimeout(() => useCamera.setState({ tag: null }), TAG_MS);
  },
}));

// A hidden <video> that keeps playing while the camera is on, whatever scene is shown: frames are drawn from it.
let video: HTMLVideoElement | null = null;

function captureVideo(): HTMLVideoElement {
  if (!video) {
    video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.setAttribute("aria-hidden", "true");
    // In the DOM (iOS Safari does not play detached videos) but invisible and out of the way.
    Object.assign(video.style, { position: "fixed", width: "1px", height: "1px", opacity: "0", pointerEvents: "none", left: "0", top: "0" });
    document.body.appendChild(video);
  }
  return video;
}

// Every start and stop takes a new number: a start that finds a newer one when its stream or video comes (a quick
// close and open, React StrictMode's second mount) stops its own stream and leaves the camera to the newer call.
let generation = 0;

/** Turns the camera on; asking for the other side while it is on stops the current stream and starts that one.
 *  A start overtaken by a newer start or stop answers false and leaves nothing running. */
export async function startCamera(facing: Facing = "user"): Promise<boolean> {
  const s = useCamera.getState();
  if (s.starting) return s.on;
  if (s.on && s.facing === facing) return true;
  if (s.on) {
    s.stream?.getTracks().forEach((t) => t.stop());
    if (video) video.srcObject = null;
    useCamera.setState({ on: false, stream: null });
  }
  const my = ++generation;
  useCamera.setState({ starting: true, error: null });
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    const overtaken = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (video && video.srcObject === stream) video.srcObject = null;
      return false;
    };
    if (my !== generation) return overtaken();
    const v = captureVideo();
    v.srcObject = stream;
    await v.play().catch(() => {});
    if (my !== generation) return overtaken();
    useCamera.setState({ on: true, starting: false, stream, facing });
    return true;
  } catch (e) {
    if (my !== generation) return false;
    const denied = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
    useCamera.setState({ on: false, starting: false, stream: null, error: denied ? "denied" : "unavailable" });
    return false;
  }
}

/** One button turns it off (F-26); a paused session turns it off too. */
export function stopCamera(): void {
  generation++; // a start still on its way stops its own stream when it comes
  const { stream } = useCamera.getState();
  stream?.getTracks().forEach((t) => t.stop());
  if (video) video.srcObject = null;
  useCamera.getState().setTag(null);
  useCamera.setState({ on: false, starting: false, stream: null });
}

/** Scaled size so the long side is at most `max` px. */
export function fitSize(w: number, h: number, max = FRAME_LONG_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", quality));
}

/** The current frame as JPEG (long side ≤ 768 px, quality 0.7, ≤ 150 KB), or null when the camera is off.
 *  With `aspect` (width / height) the middle of the frame is cut to it first, and with `mirror` it is flipped
 *  left to right: as the studio mirror shows it. */
export async function captureFrame(opts: { aspect?: number; mirror?: boolean } = {}): Promise<Blob | null> {
  const { on } = useCamera.getState();
  const v = video;
  if (!on || !v || v.videoWidth === 0) return null;
  let sw = v.videoWidth;
  let sh = v.videoHeight;
  if (opts.aspect && opts.aspect > 0) {
    if (sw / sh > opts.aspect) sw = sh * opts.aspect;
    else sh = sw / opts.aspect;
  }
  const sx = (v.videoWidth - sw) / 2;
  const sy = (v.videoHeight - sh) / 2;
  const { w, h } = fitSize(sw, sh);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d");
  if (!g) return null;
  if (opts.mirror) {
    g.translate(w, 0);
    g.scale(-1, 1);
  }
  g.drawImage(v, sx, sy, sw, sh, 0, 0, w, h);
  for (const q of [FRAME_QUALITY, 0.55, 0.4]) {
    const blob = await toJpeg(canvas, q);
    if (blob && blob.size <= FRAME_MAX_BYTES) return blob;
  }
  return null;
}
