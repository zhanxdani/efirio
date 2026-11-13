import { describe, expect, it } from "vitest";
import { isEmbeddedBrowser, lacksMediaDevices } from "./embedded";
import { qrMatrix, qrPath } from "./qr";
import { formatDayMonth } from "./dates";
import { readEnv } from "./env";

describe("embedded browser (F-5)", () => {
  it("detects Telegram and Instagram in-app browsers", () => {
    expect(isEmbeddedBrowser("Mozilla/5.0 (iPhone) Mobile/15E148 Telegram-iOS/10.0", {})).toBe(true);
    expect(isEmbeddedBrowser("Mozilla/5.0 (Linux; Android 14) Instagram 300.0", {})).toBe(true);
    expect(isEmbeddedBrowser("Mozilla/5.0 (Linux; Android 14; wv) Chrome/120", {})).toBe(true); // Android WebView inside an app
    expect(isEmbeddedBrowser("Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile Safari/537.36", {})).toBe(false);
    expect(isEmbeddedBrowser("Mozilla/5.0 Safari/604.1", { TelegramWebviewProxy: {} })).toBe(true);
    expect(isEmbeddedBrowser("Mozilla/5.0 (Macintosh) Safari/605.1.15", {})).toBe(false);
  });
  it("notices the lack of camera and microphone APIs", () => {
    expect(lacksMediaDevices({})).toBe(true);
    expect(lacksMediaDevices({ mediaDevices: {} })).toBe(false);
  });
});

describe("QR", () => {
  it("encodes a t.me link into a square matrix with finder patterns", () => {
    const m = qrMatrix("https://t.me/efirio_bot?start=login_abcdefgh12345678");
    expect(m.length).toBeGreaterThanOrEqual(25);
    expect(m.every((row) => row.length === m.length)).toBe(true);
    // top-left finder pattern: dark border, light ring
    expect(m[0]![0]).toBe(true);
    expect(m[0]![6]).toBe(true);
    expect(m[1]![1]).toBe(false);
    expect(qrPath(m)).toMatch(/^M\d+ \d+h\d+v1h-\d+z/);
  });
});

describe("dates and env", () => {
  it("formats the reset date in Russian", () => {
    expect(formatDayMonth("2026-12-01")).toBe("1 декабря");
  });
  it("only public env values, trimmed", () => {
    expect(readEnv({ VITE_SUPABASE_URL: " https://x.supabase.co/ ", VITE_SUPABASE_ANON_KEY: "k" } as ImportMetaEnv)).toEqual({
      supabaseUrl: "https://x.supabase.co",
      supabaseAnonKey: "k",
      botUsername: null,
    });
  });
});
