import { describe, expect, it } from "vitest";
import { encodeWav, resample, wavBytes } from "./audio";
import { fitSize } from "../camera/camera";
import { palmPoint } from "../camera/hands";
import { waveState } from "../stage/Stage";

describe("audio helpers", () => {
  it("encodeWav writes a 16 kHz mono 16-bit WAV of the right size", () => {
    expect(encodeWav(new Float32Array(16000)).size).toBe(44 + 32000);
    const b = new DataView(wavBytes(new Float32Array(16000)));
    expect(String.fromCharCode(b.getUint8(0), b.getUint8(1), b.getUint8(2), b.getUint8(3))).toBe("RIFF");
    expect(b.getUint32(24, true)).toBe(16000);
    expect(b.getUint16(22, true)).toBe(1);
    expect(b.getUint32(40, true)).toBe(32000);
  });

  it("encodeWav clips samples outside -1..1", () => {
    const b = new DataView(wavBytes(new Float32Array([2, -2])));
    expect(b.getInt16(44, true)).toBe(32767);
    expect(b.getInt16(46, true)).toBe(-32768);
  });

  it("resample 48 kHz -> 16 kHz keeps the duration", () => {
    expect(resample(new Float32Array(48000), 48000).length).toBe(16000);
    const same = new Float32Array(10);
    expect(resample(same, 16000)).toBe(same);
  });
});

describe("camera helpers", () => {
  it("frames are scaled to a long side of 768 px at most (F-24)", () => {
    expect(fitSize(1280, 720)).toEqual({ w: 768, h: 432 });
    expect(fitSize(720, 1280)).toEqual({ w: 432, h: 768 });
    expect(fitSize(640, 480)).toEqual({ w: 640, h: 480 });
  });

  it("the palm point is mirrored for the selfie view and clamped", () => {
    const hand = Array.from({ length: 21 }, () => ({ x: 0.2, y: 0.6 }));
    const p = palmPoint(hand)!;
    expect(p.x).toBeCloseTo(0.8);
    expect(p.y).toBeCloseTo(0.6);
    expect(palmPoint([])).toBeNull();
    expect(palmPoint([{ x: -1, y: 2 }])).toEqual({ x: 1, y: 1 });
  });
});

describe("wave state (F-20)", () => {
  it("maps the session and the break onto the eight wave states", () => {
    expect(waveState("off", false, false)).toBe("idle");
    expect(waveState("off", false, true)).toBe("thinking"); // a typed turn
    expect(waveState("listening", false, false)).toBe("listening");
    expect(waveState("recording", false, false)).toBe("listening");
    expect(waveState("starting", false, false)).toBe("thinking");
    expect(waveState("speaking", false, false)).toBe("speaking");
    expect(waveState("paused", false, false)).toBe("paused");
    expect(waveState("limit", false, false)).toBe("limit");
    expect(waveState("listening", true, false)).toBe("limit"); // «Перерыв»
    expect(waveState("error", false, false)).toBe("error");
  });
});
