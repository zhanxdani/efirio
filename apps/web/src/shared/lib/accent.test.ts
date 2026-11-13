import { beforeEach, describe, expect, it } from "vitest";
import { ACCENT_STORAGE_KEY, applyAccent, initAccent, readStoredAccent } from "./accent";

describe("accent", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute("data-accent");
  });

  it("defaults to lime", () => {
    expect(initAccent()).toBe("lime");
    expect(document.documentElement.dataset.accent).toBe("lime");
  });

  it("is remembered in localStorage until the profile loads", () => {
    applyAccent("powder");
    expect(localStorage.getItem(ACCENT_STORAGE_KEY)).toBe("powder");
    document.documentElement.removeAttribute("data-accent");
    expect(initAccent()).toBe("powder");
    expect(document.documentElement.dataset.accent).toBe("powder");
  });

  it("ignores junk in storage", () => {
    localStorage.setItem(ACCENT_STORAGE_KEY, "red");
    expect(readStoredAccent()).toBeNull();
    expect(initAccent()).toBe("lime");
  });
});
