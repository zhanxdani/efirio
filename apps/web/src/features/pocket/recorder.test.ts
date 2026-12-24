import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canRecord, MIN_TAKE_MS, pickMime, recordBlock, saveVideo, TakeRecorder, videoFileName, type Take } from "./recorder";
import type { TgWebApp } from "../../shared/lib/telegram";

type Track = { kind: "video" | "audio"; id: string; readyState: "live" | "ended" };
const track = (kind: Track["kind"], id: string = kind): Track => ({ kind, id, readyState: "live" });

/** A stand-in MediaStream: just its tracks. */
class FakeStream {
  constructor(public tracks: Track[] = []) {}
  getTracks() { return this.tracks; }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === "video"); }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === "audio"); }
}
const stream = (...tracks: Track[]) => new FakeStream(tracks) as unknown as MediaStream;

/** A stand-in MediaRecorder: hands out one chunk and fires onstop when stopped. */
class FakeRecorder {
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(public stream: FakeStream, mime: string) { this.mimeType = mime; }
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["video-bytes"]) });
    this.onstop?.();
  }
}

let made: FakeRecorder[] = [];
const create = (s: MediaStream, mime: string) => {
  const r = new FakeRecorder(s as unknown as FakeStream, mime);
  made.push(r);
  return r as unknown as MediaRecorder;
};
const FORMAT = { mime: "video/mp4", ext: "mp4" as const };

beforeEach(() => {
  made = [];
  vi.stubGlobal("MediaStream", FakeStream);
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function recorder(o: { video?: MediaStream; audio?: MediaStream | null; maxMs?: number; onAutoStop?: (t: Take | null) => void } = {}) {
  return new TakeRecorder({
    video: o.video ?? stream(track("video")),
    audio: o.audio === undefined ? stream(track("audio", "mic")) : o.audio,
    maxMs: o.maxMs ?? 180_000,
    onAutoStop: o.onAutoStop,
    create,
    format: FORMAT,
  });
}

describe("pickMime", () => {
  it("prefers mp4, then webm; nothing supported → null", () => {
    expect(pickMime((m) => m.startsWith("video/webm"))).toEqual({ mime: "video/webm;codecs=vp9,opus", ext: "webm" });
    expect(pickMime((m) => m === "video/mp4")).toEqual({ mime: "video/mp4", ext: "mp4" });
    expect(pickMime(() => true)).toEqual({ mime: "video/mp4;codecs=avc1,mp4a", ext: "mp4" });
    expect(pickMime(() => false)).toBeNull();
  });
});

describe("TakeRecorder", () => {
  it("a second start while recording → false; a second stop → null", async () => {
    const r = recorder();
    expect(r.start()).toBe(true);
    expect(r.recording).toBe(true);
    expect(r.start()).toBe(false);
    vi.setSystemTime(2000);
    const [a, b] = await Promise.all([r.stop(), r.stop()]);
    expect(a?.ms).toBe(2000);
    expect(b).toBeNull();
    expect(await r.stop()).toBeNull();
    expect(made).toHaveLength(1);
  });

  it("start before the camera is on (no video track) → false, nothing recorded", async () => {
    const r = recorder({ video: stream() });
    expect(r.start()).toBe(false);
    expect(r.recording).toBe(false);
    expect(await r.stop()).toBeNull();
    expect(made).toHaveLength(0);
  });

  it("an ended video track does not count", () => {
    const v = track("video");
    v.readyState = "ended";
    expect(recorder({ video: stream(v) }).start()).toBe(false);
  });

  it("a take shorter than a second is dropped; two seconds is a take", async () => {
    const r = recorder();
    r.start();
    vi.setSystemTime(MIN_TAKE_MS / 2);
    expect(await r.stop()).toBeNull();
    r.start();
    vi.setSystemTime(MIN_TAKE_MS / 2 + 2000);
    const take = await r.stop();
    expect(take).toMatchObject({ ms: 2000, mime: "video/mp4", ext: "mp4" });
    expect(take?.blob.size).toBeGreaterThan(0);
  });

  it("stops by itself at maxMs and hands the take to onAutoStop", async () => {
    const onAutoStop = vi.fn();
    const r = recorder({ maxMs: 15_000, onAutoStop });
    r.start();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(r.recording).toBe(false);
    expect(onAutoStop).toHaveBeenCalledTimes(1);
    expect((onAutoStop.mock.calls[0]![0] as Take).ms).toBe(15_000);
    expect(await r.stop()).toBeNull();
  });

  it("the microphone track goes into the recorded stream; without audio only video", () => {
    const withMic = recorder();
    withMic.start();
    expect(made[0]!.stream.tracks.map((t) => t.id)).toEqual(["video", "mic"]);
    const silent = recorder({ audio: null });
    silent.start();
    expect(made[1]!.stream.tracks.map((t) => t.id)).toEqual(["video"]);
  });
});

describe("videoFileName", () => {
  it("drops characters files cannot have", () => {
    expect(videoFileName("reel", "Мой завтрак: 5/минут", 2, "mp4")).toBe("lefiria-Мой завтрак 5минут-дубль-2.mp4");
    expect(videoFileName("story", "что угодно", 3, "webm")).toBe("lefiria-сторис-3.webm");
    expect(videoFileName("reel", ' <>"|?* ', 1, "mp4")).toBe("lefiria-ролик-дубль-1.mp4");
  });
});

describe("saveVideo", () => {
  const take: Take = { blob: new Blob(["v"], { type: "video/mp4" }), mime: "video/mp4;codecs=avc1,mp4a", ext: "mp4", ms: 2000 };

  it("shares the file when the phone can", async () => {
    const share = vi.fn(async () => {});
    const r = await saveVideo(take, "a.mp4", { canShare: () => true, share });
    expect(r).toBe("shared");
    const files = (share.mock.calls[0] as unknown as [{ files: File[] }])[0].files;
    expect(files[0]!.name).toBe("a.mp4");
    expect(files[0]!.type).toBe("video/mp4");
  });

  it("closing the share sheet (AbortError) is not a save", async () => {
    const share = vi.fn(async () => { throw new DOMException("cancelled", "AbortError"); });
    expect(await saveVideo(take, "a.mp4", { canShare: () => true, share })).toBe("cancelled");
  });

  it("without canShare the file is downloaded", async () => {
    vi.useRealTimers();
    const createObjectURL = vi.fn(() => "blob:x");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    expect(await saveVideo(take, "a.mp4", { canShare: undefined as unknown as Navigator["canShare"], share: undefined as unknown as Navigator["share"] })).toBe("downloaded");
    expect(click).toHaveBeenCalled();
    expect(createObjectURL).toHaveBeenCalled();
  });
});

/** Inside Telegram: the script is on the page and carries launch data. */
function asTelegram(on: boolean) {
  (window as { Telegram?: { WebApp?: Partial<TgWebApp> } }).Telegram = on ? { WebApp: { initData: "auth_date=1&hash=aa" } } : undefined;
}

describe("recordBlock (F-4c: a take must have a way out of the phone's memory)", () => {
  const share = async () => {};
  afterEach(() => {
    asTelegram(false);
    vi.unstubAllGlobals();
  });

  it("a browser with MediaRecorder records; without it there is nothing to record with", () => {
    vi.stubGlobal("MediaRecorder", class {});
    expect(recordBlock({})).toBeNull();
    expect(canRecord()).toBe(true);
    vi.stubGlobal("MediaRecorder", undefined);
    expect(recordBlock({})).toBe("no_recorder");
    expect(canRecord()).toBe(false);
  });

  it("inside Telegram recording is on only where «Поделиться» takes a video: otherwise the take could not be kept", () => {
    vi.stubGlobal("MediaRecorder", class {});
    asTelegram(true);
    expect(recordBlock({})).toBe("telegram");
    expect(recordBlock({ share, canShare: () => false })).toBe("telegram");
    expect(recordBlock({ share, canShare: () => true })).toBeNull();
  });
});

describe("saveVideo inside Telegram", () => {
  const take: Take = { blob: new Blob(["v"], { type: "video/mp4" }), mime: "video/mp4", ext: "mp4", ms: 2000 };
  afterEach(() => asTelegram(false));

  it("never pretends to download: without «Поделиться» the save fails and the take stays", async () => {
    asTelegram(true);
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const none = { canShare: undefined as unknown as Navigator["canShare"], share: undefined as unknown as Navigator["share"] };
    expect(await saveVideo(take, "a.mp4", none)).toBe("failed");
    const refused = vi.fn(async () => { throw new DOMException("no gesture", "NotAllowedError"); });
    expect(await saveVideo(take, "a.mp4", { canShare: () => true, share: refused })).toBe("failed");
    expect(click).not.toHaveBeenCalled();
  });
});
