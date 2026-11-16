import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@1";
import { encodeWav, isJpeg, parseWav } from "./wav.ts";
import { silentMp3 } from "./speech.ts";

Deno.test("parseWav reads rate, channels and duration from the header", () => {
  const info = parseWav(encodeWav(new Float32Array(16000 * 3), 16000))!;
  assertEquals([info.sampleRate, info.channels, info.bitsPerSample], [16000, 1, 16]);
  assertAlmostEquals(info.seconds, 3, 1e-9);
});

Deno.test("parseWav walks extra chunks and refuses non-WAV input", () => {
  const plain = encodeWav(new Float32Array(1600));
  // insert a LIST chunk between fmt and data
  const list = new Uint8Array([0x4c, 0x49, 0x53, 0x54, 4, 0, 0, 0, 1, 2, 3, 4]);
  const withList = new Uint8Array(plain.length + list.length);
  withList.set(plain.subarray(0, 36));
  withList.set(list, 36);
  withList.set(plain.subarray(36), 36 + list.length);
  assertAlmostEquals(parseWav(withList)!.seconds, 0.1, 1e-9);
  assertEquals(parseWav(new Uint8Array(100)), null);
  assertEquals(parseWav(new TextEncoder().encode("RIFF....WAVEjunk".padEnd(60, "x"))), null);
});

Deno.test("a truncated data chunk counts only the bytes present (no trusting the declared size)", () => {
  const w = encodeWav(new Float32Array(16000));
  assertAlmostEquals(parseWav(w.subarray(0, 44 + 16000))!.seconds, 0.5, 1e-9);
});

Deno.test("isJpeg and the mock mp3", () => {
  assert(isJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])));
  assert(!isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47])));
  const mp3 = silentMp3(3);
  assertEquals(mp3.length, 417 * 3);
  assertEquals([mp3[417], mp3[418]], [0xff, 0xfb]);
});
