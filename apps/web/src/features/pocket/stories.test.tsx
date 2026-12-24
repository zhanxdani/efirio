import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import "../../i18n";
import type { StoryCard, TodayView } from "../../types/db";
import type { Facing } from "../camera/camera";
import type { SaveResult } from "./recorder";

vi.mock("../auth/AuthProvider", () => ({ useAuth: () => ({ status: "signed_in", userId: "u1" }) }));
vi.mock("../auth/useProfile", () => ({ useProfile: () => ({ data: { timezone: "UTC", assistant_name: "Эфи" } }) }));

class FakeTrack {
  readyState: "live" | "ended" = "live";
  constructor(public kind: "video" | "audio", public id: string) {}
  stop = vi.fn(() => { this.readyState = "ended"; });
}
class FakeStream {
  constructor(public tracks: FakeTrack[] = []) {}
  getTracks() { return this.tracks; }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === "video"); }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === "audio"); }
}
let recorders: FakeMediaRecorder[] = [];
class FakeMediaRecorder {
  static isTypeSupported = (m: string) => m.startsWith("video/mp4");
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(public stream: FakeStream, opts?: { mimeType?: string }) {
    this.mimeType = opts?.mimeType ?? "";
    recorders.push(this);
  }
  start() { this.state = "recording"; }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["video"]) });
    this.onstop?.();
  }
}

const startCamera = vi.fn(async (facing: Facing = "user"): Promise<boolean> => {
  useCamera.setState({ on: true, facing, error: null, stream: new FakeStream([new FakeTrack("video", "cam")]) as unknown as MediaStream });
  return true;
});
const startCameraImpl = startCamera.getMockImplementation()!;
const stopCamera = vi.fn(() => useCamera.setState({ on: false, stream: null }));
vi.mock("../camera/camera", async (orig) => ({
  ...(await orig<typeof import("../camera/camera")>()),
  startCamera: (f?: Facing) => startCamera(f),
  stopCamera: () => stopCamera(),
}));

let mic = new FakeStream([new FakeTrack("audio", "mic")]);
const openMic = vi.fn(async () => mic as unknown as MediaStream);
vi.mock("../voice/audio", async (orig) => ({ ...(await orig<typeof import("../voice/audio")>()), openMic: () => openMic() }));

const fakeSession = {
  active: false,
  start: vi.fn(async () => { fakeSession.active = true; return true; }),
  pause: vi.fn(async () => { fakeSession.active = false; }),
};
const fakeVoice = create(() => ({ status: "off", walkie: false, shootLimited: false, onBreak: false }));
vi.mock("../voice/controller", () => ({ session: fakeSession, useVoice: fakeVoice, micLevel: () => 0 }));

const markStoryShot = vi.fn(async (_id: number) => {});
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  markStoryShot: (id: number) => markStoryShot(id),
  refreshContent: vi.fn(async () => {}),
  touchSeen: vi.fn(async () => {}),
}));
vi.mock("../ration/store", async (orig) => ({
  ...(await orig<typeof import("../ration/store")>()),
  fetchMealTimes: vi.fn(async () => []),
}));
const saveVideo = vi.fn(async (): Promise<SaveResult> => "shared");
vi.mock("./recorder", async (orig) => ({
  ...(await orig<typeof import("./recorder")>()),
  saveVideo: (...a: unknown[]) => saveVideo(...(a as [])),
}));

const { useCamera } = await import("../camera/camera");
const { useContent } = await import("../content/store");
const { localDay } = await import("../ration/store");
const { useStage } = await import("../stage/store");
const { EMPTY_POCKET, RETURN_AFTER_MS, usePocket } = await import("./store");
const { TaskScene } = await import("./TaskScene");
const { usePocketLifecycle } = await import("./usePocketLifecycle");
const { HOLD_MS, storyPress } = await import("./storyButton");

const DAY = localDay(new Date("2026-12-05T12:00:00Z"), "UTC");
const story = (n: number, status: StoryCard["status"] = "ready"): StoryCard => ({
  id: 100 + n, n, status,
  show: ["Покажи чашку кофе крупно", "Крупно руки и банка", "Окно и утренний свет"][n - 1]!,
  text: ["Шесть утра, малыш уже не спит. А я успеваю кофе за две минуты.", "Овсянка с вечера — утром только достать.", "Пять минут тишины — и день мой."][n - 1]!,
});
function today(stories: StoryCard[]): TodayView {
  return { day: DAY, topics: [], extra: [], writing: 0, shot: 0, total: 0, stories, topicsAt: null };
}
const CARD = { kind: "stories" as const, title: "pocket.stories.titleAll", why: "pocket.stories.whyPlain", params: { left: 3, minutes: 9 } };

const btn = (name: string) => screen.getByRole("button", { name });
const noBtn = (name: string) => screen.queryByRole("button", { name });
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const tap = async (name: string) => {
  await act(async () => void fireEvent.click(btn(name)));
  await settle();
};
/** A short press of the record button: start, or stop when recording. */
const press = async () => {
  const b = screen.getByTestId("story-shutter");
  await act(async () => void fireEvent.pointerDown(b));
  await later(100);
  await act(async () => void fireEvent.pointerUp(b));
  await settle();
};
const dialog = () => screen.queryByRole("alertdialog");

async function open(stories: StoryCard[] = [story(1), story(2), story(3)]) {
  useContent.setState({ today: today(stories), ideas: [], locations: [] });
  render(<TaskScene />);
  await act(async () => useStage.getState().startTask(CARD));
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
  localStorage.clear();
  vi.clearAllMocks();
  recorders = [];
  mic = new FakeStream([new FakeTrack("audio", "mic")]);
  fakeSession.active = false;
  saveVideo.mockImplementation(async () => "shared");
  useContent.getState().reset();
  usePocket.setState({ ...EMPTY_POCKET, lastMinutes: null });
  useStage.setState({ scene: "task", pocketView: "card", toast: null });
  useCamera.setState({ on: false, facing: "user", error: null, stream: null });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  vi.stubGlobal("MediaStream", FakeStream);
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:story"), revokeObjectURL: vi.fn() });
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: vi.fn(() => Promise.resolve({ release: vi.fn(() => Promise.resolve()) })) } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("storyPress", () => {
  it("a short press starts, the next short press stops; a hold records until it is let go", () => {
    let s = { down: null as number | null, recording: false };
    const run = (ev: "down" | "up", now: number) => {
      const r = storyPress(s, ev, now);
      s = r.state;
      return r.action;
    };
    expect([run("down", 0), run("up", 100), run("down", 200), run("up", 300)]).toEqual(["start", null, "stop", null]);
    expect(s.recording).toBe(false);
    expect([run("down", 1000), run("up", 1800)]).toEqual(["start", "stop"]);
    expect(HOLD_MS).toBe(300);
    expect([run("down", 2000), run("up", 2000 + HOLD_MS - 1)]).toEqual(["start", null]);
  });
});

describe("the stories screen", () => {
  it("starts on the first story not shot: the segments, «сторис 2 из 3», the in-frame line and the whole phrase", async () => {
    await open([story(1, "shot"), story(2), story(3)]);
    const rec = screen.getByTestId("story-recorder");
    expect(within(rec).getAllByTestId("story-seg").map((s) => s.getAttribute("data-state"))).toEqual(["done", "current", "todo"]);
    expect(screen.getByText("сторис 2 из 3")).toBeTruthy();
    expect(screen.getByText("🎬 Крупно руки и банка")).toBeTruthy();
    expect(screen.getByText("Овсянка с вечера — утром только достать.")).toBeTruthy();
    expect(screen.getByText("держи кнопку — до 15 секунд")).toBeTruthy();
    expect(rec.querySelector("video")!.style.transform).toBe("scaleX(-1)");
    expect(startCamera).toHaveBeenCalledWith("user");
  });

  it("until the camera is on, the record button is disabled (a press would record nothing)", async () => {
    startCamera.mockImplementationOnce(() => new Promise<boolean>(() => {}));
    await open();
    expect((screen.getByTestId("story-shutter") as HTMLButtonElement).disabled).toBe(true);
    act(() => useCamera.setState({ on: true, facing: "user", error: null, stream: new FakeStream([new FakeTrack("video", "cam")]) as unknown as MediaStream }));
    expect((screen.getByTestId("story-shutter") as HTMLButtonElement).disabled).toBe(false);
  });

  it("⟲ while the camera is still starting does nothing: no «Камера недоступна» (a start during a start answers false)", async () => {
    startCamera.mockImplementationOnce(() => new Promise<boolean>(() => {})); // the first start is on its way
    startCamera.mockImplementationOnce(async () => false).mockImplementationOnce(async () => false); // as the real camera
    await open();
    await tap("Сменить камеру");
    expect(startCamera).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Камера недоступна/)).toBeNull();
    expect((screen.getByTestId("story-shutter") as HTMLButtonElement).disabled).toBe(true); // still waiting for the camera
    startCamera.mockReset();
    startCamera.mockImplementation(startCameraImpl);
  });

  it("inside Telegram without the system «Поделиться»: no recording, and the hint says why (F-4c)", async () => {
    (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: "auth_date=1&hash=aa" } };
    try {
      await open();
      expect(screen.getByText(/В Telegram на этом телефоне видео не сохранить/)).toBeTruthy();
      expect(screen.queryByText(/Камера недоступна/)).toBeNull();
    } finally {
      (window as { Telegram?: unknown }).Telegram = undefined;
    }
  });

  it("no voice session: the prompter's microphone does not start, a listening session pauses; the recording's microphone opens and closes on exit", async () => {
    fakeSession.active = true;
    await open();
    expect(fakeSession.pause).toHaveBeenCalled();
    expect(fakeSession.start).not.toHaveBeenCalled();
    expect(openMic).toHaveBeenCalledTimes(1);
    await press();
    expect(recorders[0]!.stream.tracks.map((t) => t.id)).toEqual(["cam", "mic"]);
    await later(3000);
    await press();
    await tap("Выйти"); // the take is unsaved: asks
    await act(async () => void fireEvent.click(within(dialog()!).getByRole("button", { name: "Выйти" })));
    await settle();
    expect(useStage.getState().pocketView).toBe("card");
    expect(mic.tracks[0]!.stop).toHaveBeenCalled();
    expect(stopCamera).toHaveBeenCalled();
  });

  it("the ring is 15 seconds: then it stops by itself", async () => {
    await open();
    await act(async () => void fireEvent.pointerDown(screen.getByTestId("story-shutter")));
    await settle();
    expect(screen.getByTestId("story-shutter").getAttribute("data-state")).toBe("recording");
    await later(15_000);
    await settle();
    expect(screen.getByText("Сторис 1 из 3 готова · 0:15")).toBeTruthy();
  });

  it("after a take: «Сторис 1 из 3 готова · 0:12», the preview, «Сторис 2 из 3 →», «В «Фото»», «В Instagram», «переснять»; marked shot", async () => {
    await open();
    await press();
    await later(12_000);
    await press();
    expect(screen.getByText("Сторис 1 из 3 готова · 0:12")).toBeTruthy();
    expect(screen.getByTestId("take-preview").getAttribute("src")).toBe("blob:story");
    expect(btn("Сторис 2 из 3 →")).toBeTruthy();
    expect(btn("В «Фото»")).toBeTruthy();
    expect(btn("В Instagram")).toBeTruthy();
    expect(btn("переснять")).toBeTruthy();
    expect(markStoryShot).toHaveBeenCalledWith(101);
    await tap("В «Фото»");
    expect(saveVideo).toHaveBeenCalledWith(expect.objectContaining({ ext: "mp4" }), "lefiria-сторис-1.mp4");
  });

  it("«Сторис 2 из 3 →» without saving asks; after «Поделиться» it does not", async () => {
    await open();
    await press();
    await later(3000);
    await press();
    await tap("Сторис 2 из 3 →");
    expect(within(dialog()!).getByText("Видео не сохранено. Выйти без него?")).toBeTruthy();
    await act(async () => void fireEvent.click(within(dialog()!).getByRole("button", { name: "Выйти" })));
    await settle();
    expect(screen.getByText("сторис 2 из 3")).toBeTruthy();
    expect(screen.getByText("Овсянка с вечера — утром только достать.")).toBeTruthy();

    await press();
    await later(3000);
    await press();
    await tap("В Instagram");
    await tap("Сторис 3 из 3 →");
    expect(dialog()).toBeNull();
    expect(screen.getByText("сторис 3 из 3")).toBeTruthy();
  });

  it("the third: «Готово» instead of «→» → «Дело сделано»", async () => {
    usePocket.setState({ startedAt: Date.now() });
    await open([story(1, "shot"), story(2, "shot"), story(3)]);
    await press();
    await later(4000);
    await press();
    expect(noBtn("Сторис 4 из 3 →")).toBeNull();
    await tap("В «Фото»");
    await tap("Готово");
    expect(useStage.getState().pocketView).toBe("done");
    expect(usePocket.getState().done).toContain("stories");
    expect(screen.queryByTestId("story-recorder")).toBeNull();
  });

  it("back after 31 minutes in the background with the take on screen: it stays, not the task card", async () => {
    let visibility: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    renderHook(() => usePocketLifecycle());
    await open();
    await press();
    await later(3000);
    visibility = "hidden";
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(screen.getByText("Сторис 1 из 3 готова · 0:03")).toBeTruthy(); // folding away stopped the take
    vi.setSystemTime(Date.now() + RETURN_AFTER_MS + 60_000);
    visibility = "visible";
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(useStage.getState().pocketView).toBe("stories");
    expect(screen.getByText("Сторис 1 из 3 готова · 0:03")).toBeTruthy();
  });
});
