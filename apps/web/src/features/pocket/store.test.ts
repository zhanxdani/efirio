import { beforeEach, describe, expect, it } from "vitest";
import { EMPTY_POCKET, loadPocket, POCKET_KEY, RETURN_AFTER_MS, usePocket } from "./store";

const MIN = 60_000;

beforeEach(() => {
  localStorage.clear();
  usePocket.setState({ ...EMPTY_POCKET });
});

describe("usePocket", () => {
  it("«Хватит на сегодня» holds for that day only (midnight with the app open)", () => {
    usePocket.getState().enough("2026-12-05");
    expect(usePocket.getState().isEnough("2026-12-05")).toBe(true);
    expect(usePocket.getState().isEnough("2026-12-06")).toBe(false);
  });

  it("a new day clears skipped, offered and done; the same day keeps them", () => {
    const s = usePocket.getState();
    s.offer("reel", "2026-12-05");
    s.skip("reel");
    s.start("idea", 0);
    s.finish("idea", MIN);
    usePocket.getState().newDay("2026-12-05");
    expect(usePocket.getState()).toMatchObject({ skipped: ["reel"], offered: ["reel"], done: ["idea"] });
    usePocket.getState().newDay("2026-12-06");
    expect(usePocket.getState()).toMatchObject({ skipped: [], offered: [], done: [] });
  });

  it("skipping again moves the task to the end; offering twice keeps one", () => {
    const s = usePocket.getState();
    s.skip("reel");
    s.skip("idea");
    s.skip("reel");
    expect(usePocket.getState().skipped).toEqual(["idea", "reel"]);
    s.offer("idea", "2026-12-05");
    s.offer("idea", "2026-12-05");
    expect(usePocket.getState().offered).toEqual(["idea"]);
  });

  it("opens the task again after 30 minutes in the background, not after 29", () => {
    const t = 1_000_000;
    expect(usePocket.getState().shouldOpenOnReturn(t)).toBe(false);
    usePocket.getState().hide(t);
    expect(usePocket.getState().shouldOpenOnReturn(t + 29 * MIN)).toBe(false);
    expect(usePocket.getState().shouldOpenOnReturn(t + RETURN_AFTER_MS)).toBe(true);
  });

  it("start + finish 12 minutes later → 12 minutes, the task is done", () => {
    usePocket.getState().start("reel", 5 * MIN);
    expect(usePocket.getState()).toMatchObject({ startedAt: 5 * MIN, from: "task" });
    expect(usePocket.getState().finish("reel", 17 * MIN)).toBe(12);
    expect(usePocket.getState()).toMatchObject({ startedAt: null, done: ["reel"] });
    // finishing without a start counts no minutes
    expect(usePocket.getState().finish("idea", 20 * MIN)).toBe(0);
  });

  it("is kept on the device and read back; a broken value gives the empty state", () => {
    usePocket.getState().enough("2026-12-05");
    usePocket.getState().offer("place", "2026-12-05");
    usePocket.getState().openMenu(42);
    expect(JSON.parse(localStorage.getItem(POCKET_KEY) ?? "{}")).toMatchObject({ enoughDay: "2026-12-05", offered: ["place"], menuOpenedAt: 42 });
    expect(loadPocket()).toMatchObject({ enoughDay: "2026-12-05", offered: ["place"], day: "2026-12-05", menuOpenedAt: 42 });
    localStorage.setItem(POCKET_KEY, "{broken");
    expect(loadPocket()).toEqual({});
    localStorage.setItem(POCKET_KEY, JSON.stringify({ offered: ["nope", 3], enoughDay: 7, done: "x" }));
    expect(loadPocket()).toEqual({ offered: [] });
  });
});
