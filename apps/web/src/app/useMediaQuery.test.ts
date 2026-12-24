import { afterEach, describe, expect, it } from "vitest";
import { isDesktopNow } from "./useMediaQuery";

const wide = (matches: boolean) => {
  window.matchMedia = ((query: string) => ({ matches, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
};

afterEach(() => {
  (window as { Telegram?: unknown }).Telegram = undefined;
  // @ts-expect-error jsdom has no matchMedia of its own
  delete window.matchMedia;
});

describe("isDesktopNow", () => {
  it("a wide window is a laptop; a narrow one is not", () => {
    wide(true);
    expect(isDesktopNow()).toBe(true);
    wide(false);
    expect(isDesktopNow()).toBe(false);
  });

  it("inside Telegram even a wide window is the phone (F-4c)", () => {
    wide(true);
    (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: "auth_date=1&hash=aa" } };
    expect(isDesktopNow()).toBe(false);
  });
});
