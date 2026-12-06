import { afterEach, describe, expect, it, vi } from "vitest";
import { captureFrame, startCamera, stopCamera, useCamera } from "./camera";

describe("captureFrame", () => {
  afterEach(() => {
    stopCamera();
    vi.restoreAllMocks();
  });

  it("with an aspect, cuts the middle of the frame before scaling (9:16 from 1280×720), as the mirror shows it", async () => {
    const track = { stop: vi.fn() };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: () => Promise.resolve({ getTracks: () => [track] }) },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
    vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(1280);
    vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(720);
    const calls: string[] = [];
    const drawImage = vi.fn((..._args: unknown[]) => void calls.push("draw"));
    const ctx = {
      drawImage,
      translate: (x: number, y: number) => void calls.push(`translate ${x} ${y}`),
      scale: (x: number, y: number) => void calls.push(`scale ${x} ${y}`),
    };
    const canvas = { width: 0, height: 0, getContext: () => ctx, toBlob: (cb: (b: Blob) => void) => cb(new Blob(["x"])) };
    const create = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) =>
      tag === "canvas" ? (canvas as unknown as HTMLCanvasElement) : create(tag)) as typeof document.createElement);

    expect(await startCamera()).toBe(true);
    const blob = await captureFrame({ aspect: 9 / 16 });
    expect(blob).not.toBeNull();
    const [, sx, sy, sw, sh, dx, dy, dw, dh] = drawImage.mock.calls[0]!;
    expect([sx, sy, sw, sh]).toEqual([640 - 202.5, 0, 405, 720]);
    expect([dx, dy, dw, dh]).toEqual([0, 0, 405, 720]);
    expect([canvas.width, canvas.height]).toEqual([405, 720]);

    // without an aspect the whole frame is used, as before
    drawImage.mockClear();
    await captureFrame();
    expect(drawImage.mock.calls[0]!.slice(1)).toEqual([0, 0, 1280, 720, 0, 0, 768, 432]);
    expect(calls).toEqual(["draw", "draw"]);

    // mirrored, as the studio mirror shows it: «left» in Efi's words is left in the mirror
    calls.length = 0;
    await captureFrame({ aspect: 9 / 16, mirror: true });
    expect(calls).toEqual(["translate 405 0", "scale -1 1", "draw"]);
  });
});

describe("startCamera with a side (pocket Efi: the rear camera)", () => {
  afterEach(() => {
    stopCamera();
    vi.restoreAllMocks();
  });

  function fakeDevices() {
    const asked: MediaStreamConstraints[] = [];
    const tracks: { stop: ReturnType<typeof vi.fn> }[][] = [];
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: (c: MediaStreamConstraints) => {
          asked.push(c);
          const t = [{ stop: vi.fn() }];
          tracks.push(t);
          return Promise.resolve({ getTracks: () => t });
        },
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => Promise.resolve());
    return { asked, tracks };
  }

  it("asks for facingMode environment and keeps the side in the store", async () => {
    const { asked } = fakeDevices();
    expect(await startCamera("environment")).toBe(true);
    expect((asked[0]!.video as MediaTrackConstraints).facingMode).toBe("environment");
    expect(useCamera.getState().facing).toBe("environment");
  });

  it("with the front camera on, the rear one stops it and starts again; the same side does nothing", async () => {
    const { asked, tracks } = fakeDevices();
    await startCamera();
    expect(useCamera.getState().facing).toBe("user");
    expect(await startCamera("user")).toBe(true);
    expect(asked).toHaveLength(1);
    expect(await startCamera("environment")).toBe(true);
    expect(tracks[0]![0]!.stop).toHaveBeenCalled();
    expect(asked).toHaveLength(2);
    expect((asked[1]!.video as MediaTrackConstraints).facingMode).toBe("environment");
    expect(useCamera.getState()).toMatchObject({ on: true, facing: "environment" });
  });
});

describe("startCamera started again while a start is on its way (React StrictMode, a quick close and open)", () => {
  afterEach(() => {
    stopCamera();
    vi.restoreAllMocks();
  });

  it("the latest start wins: the hidden capture video keeps the live stream, the superseded one is stopped", async () => {
    type Stream = { getTracks: () => { stop: ReturnType<typeof vi.fn> }[] };
    const streams: Stream[] = [];
    const gum: ((s: Stream) => void)[] = [];
    const plays: (() => void)[] = [];
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: () => new Promise<Stream>((resolve) => {
          const t = [{ stop: vi.fn() }];
          const s = { getTracks: () => t };
          streams.push(s);
          gum.push(() => resolve(s));
        }),
      },
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => new Promise<void>((r) => void plays.push(r)));
    const flush = () => new Promise((r) => setTimeout(r, 0));

    // mount: the first start; the cleanup stops the camera; the second mount starts it again
    const first = startCamera("environment");
    stopCamera();
    const second = startCamera("environment");
    await flush();
    gum[0]!(streams[0]!); // the first stream comes …
    await flush();
    gum[1]!(streams[1]!); // … then the second, while the first one's video is still starting
    await flush();
    plays[0]?.();
    // the first mount is gone: it turns off what it started, as RearViewfinder does
    if (await first) stopCamera();
    plays[1]?.();
    expect(await second).toBe(true);

    const hidden = document.querySelector<HTMLVideoElement>('video[aria-hidden="true"]')!;
    expect(useCamera.getState()).toMatchObject({ on: true, facing: "environment" });
    expect(useCamera.getState().stream).toBe(streams[1]);
    expect(hidden.srcObject).toBe(streams[1]);
    expect(streams[0]!.getTracks()[0]!.stop).toHaveBeenCalled();
    expect(streams[1]!.getTracks()[0]!.stop).not.toHaveBeenCalled();
  });
});
