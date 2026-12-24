// Recording a take in the browser (pocket Efi §4, §5): the camera's video and the microphone's sound go into one
// MediaRecorder; the take stays in memory until it is shared or downloaded. Nothing is uploaded: the video lives only
// on the phone.
import { useEffect } from "react";
import { canShareFiles, inTelegram } from "../../shared/lib/telegram";

export const MIN_TAKE_MS = 1000;
export const REEL_MAX_MS = 180_000;
export const STORY_MAX_MS = 15_000;

export interface VideoFormat {
  mime: string;
  ext: "mp4" | "webm";
}

export interface Take {
  blob: Blob;
  mime: string;
  ext: "mp4" | "webm";
  ms: number;
}

/** mp4 where the browser can (Safari on iPhone, new Chrome on Android) — Instagram takes it; webm otherwise. */
const FORMATS: VideoFormat[] = [
  { mime: "video/mp4;codecs=avc1,mp4a", ext: "mp4" },
  { mime: "video/mp4", ext: "mp4" },
  { mime: "video/webm;codecs=vp9,opus", ext: "webm" },
  { mime: "video/webm", ext: "webm" },
];

export function pickMime(isSupported: (m: string) => boolean): VideoFormat | null {
  return FORMATS.find((f) => {
    try {
      return isSupported(f.mime);
    } catch {
      return false;
    }
  }) ?? null;
}

/** Can this browser record a take at all (no MediaRecorder → the plain prompter instead, design §4)? */
/** Why this device does not record: no MediaRecorder at all, or (F-4c) Telegram here cannot hand a file to the system
 *  «Поделиться» — a take would have no way out of memory, so we do not start one. null: it records. */
export function recordBlock(nav: Partial<Pick<Navigator, "share" | "canShare">> = navigator): "no_recorder" | "telegram" | null {
  if (typeof MediaRecorder === "undefined") return "no_recorder";
  if (inTelegram() && !canShareFiles(nav)) return "telegram";
  return null;
}

export function canRecord(): boolean {
  return recordBlock() === null;
}

function defaultFormat(): VideoFormat {
  const supported = typeof MediaRecorder !== "undefined" && typeof MediaRecorder.isTypeSupported === "function"
    ? (m: string) => MediaRecorder.isTypeSupported(m)
    : () => false;
  // No known type: the browser records its own default, which in practice is webm.
  return pickMime(supported) ?? { mime: "", ext: "webm" };
}

interface TakeRecorderOptions {
  video: MediaStream;
  /** The microphone (the voice session's for a reel, its own for stories); null records video only. */
  audio: MediaStream | null;
  maxMs: number;
  now?: () => number;
  /** Called with the take when maxMs stopped the recording by itself. */
  onAutoStop?: (take: Take | null) => void;
  create?: (s: MediaStream, mime: string) => MediaRecorder;
  /** The container to record; found from MediaRecorder.isTypeSupported when not given. */
  format?: VideoFormat;
}

const liveTracks = (tracks: MediaStreamTrack[]) => tracks.filter((t) => t.readyState !== "ended");

/** One take at a time. A start before the camera has a video track, a second start, a second stop: no error and no
 *  empty take (Review Focus). */
export class TakeRecorder {
  private rec: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly now: () => number;
  private readonly create: (s: MediaStream, mime: string) => MediaRecorder;
  private readonly format: VideoFormat;

  constructor(private readonly o: TakeRecorderOptions) {
    this.now = o.now ?? (() => Date.now());
    this.create = o.create ?? ((s, mime) => (mime ? new MediaRecorder(s, { mimeType: mime }) : new MediaRecorder(s)));
    this.format = o.format ?? defaultFormat();
  }

  get recording(): boolean {
    return this.rec !== null;
  }

  start(): boolean {
    if (this.rec) return false;
    const video = liveTracks(this.o.video.getVideoTracks());
    if (video.length === 0) return false;
    const audio = this.o.audio ? liveTracks(this.o.audio.getAudioTracks()) : [];
    let rec: MediaRecorder;
    try {
      rec = this.create(new MediaStream([...video, ...audio]), this.format.mime);
    } catch {
      return false;
    }
    this.chunks = [];
    rec.ondataavailable = (e: BlobEvent) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };
    try {
      rec.start(1000);
    } catch {
      return false;
    }
    this.rec = rec;
    this.startedAt = this.now();
    this.timer = setTimeout(() => {
      void this.stop().then((take) => this.o.onAutoStop?.(take));
    }, this.o.maxMs);
    return true;
  }

  async stop(): Promise<Take | null> {
    const rec = this.rec;
    if (!rec) return null;
    this.rec = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ms = this.now() - this.startedAt;
    await new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
      try {
        if (rec.state === "inactive") resolve();
        else rec.stop();
      } catch {
        resolve();
      }
    });
    if (ms < MIN_TAKE_MS || this.chunks.length === 0) return null;
    const mime = rec.mimeType || this.format.mime || `video/${this.format.ext}`;
    return { blob: new Blob(this.chunks, { type: mime }), mime, ext: this.format.ext, ms };
  }
}

/** «lefiria-{название}-дубль-{N}.mp4» / «lefiria-сторис-{N}.mp4», without characters a file name cannot have. */
export function videoFileName(kind: "reel" | "story", title: string, n: number, ext: string): string {
  if (kind === "story") return `lefiria-сторис-${n}.${ext}`;
  // eslint-disable-next-line no-control-regex
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 60).trim();
  return `lefiria-${clean || "ролик"}-дубль-${n}.${ext}`;
}

export type SaveResult = "shared" | "downloaded" | "cancelled" | "failed";

function download(file: File): SaveResult {
  try {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.name;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return "downloaded";
  } catch {
    return "failed";
  }
}

/** The system «Поделиться» with the file (→ «Фото», Instagram); without it, a download. Closing the sheet is not a save. */
export async function saveVideo(take: Take, fileName: string, nav: Pick<Navigator, "share" | "canShare"> = navigator): Promise<SaveResult> {
  const file = new File([take.blob], fileName, { type: take.mime.split(";")[0] || `video/${take.ext}` });
  let canShare = false;
  try {
    canShare = typeof nav.canShare === "function" && typeof nav.share === "function" && nav.canShare({ files: [file] });
  } catch {
    canShare = false;
  }
  if (canShare) {
    try {
      await nav.share({ files: [file] });
      return "shared";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
      // NotAllowedError and the like (no user gesture left): fall back to the file
    }
  }
  // Inside Telegram a download from memory goes nowhere: saying «в Загрузках» would lose the take (F-4c).
  if (inTelegram()) return "failed";
  return download(file);
}

/** Keeps the screen on while the recording screen is open (design §4); silently nothing where unsupported. */
export function useWakeLock(on: boolean): void {
  useEffect(() => {
    if (!on || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let live = true;
    const request = () => {
      navigator.wakeLock.request("screen").then((l) => {
        if (live) lock = l;
        else void l.release();
      }).catch(() => {});
    };
    // The lock is dropped when the page is hidden: take it again on return.
    const onVisible = () => {
      if (document.visibilityState === "visible") request();
    };
    request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => {});
    };
  }, [on]);
}
