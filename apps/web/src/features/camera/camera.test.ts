import { afterEach, describe, expect, it, vi } from "vitest";
import { captureFrame, startCamera, stopCamera } from "./camera";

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
