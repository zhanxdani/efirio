import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { ScriptFull } from "../../types/db";
import type { Facing } from "../camera/camera";
import type { SaveResult } from "./recorder";

// The shell around the recorder is stubbed: these tests are about the phone recorder and the switch to it.
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => ({ status: "signed_in", userId: "u1" }) }));
vi.mock("../auth/useProfile", () => ({ useProfile: () => ({ data: { walkie_mode: true, assistant_name: "Эфи", timezone: "UTC" } }) }));
vi.mock("../conversation/useHistory", () => ({ useHistory: () => {} }));
vi.mock("../ration/useRationSync", () => ({ useRationSync: () => {} }));
vi.mock("../content/useContentSync", () => ({ useContentSync: () => {} }));
vi.mock("../research/useResearchSync", () => ({ useResearchSync: () => {} }));
vi.mock("./usePocketLifecycle", () => ({ usePocketLifecycle: () => {} }));
vi.mock("../stage/PlanPanel", () => ({ PlanPanel: () => <div>plan</div> }));
vi.mock("../stage/Stage", () => ({ Stage: () => <div data-testid="stage" /> }));
vi.mock("../stage/MenuSheet", () => ({ MenuSheet: () => null }));
vi.mock("../conversation/ConversationPanel", () => ({ ConversationPanel: () => <div>chat</div> }));
vi.mock("../../shared/ui/Sky", () => ({ Sky: () => null }));
vi.mock("../../app/useMediaQuery", async (orig) => ({
  ...(await orig<typeof import("../../app/useMediaQuery")>()),
  useMediaQuery: () => false,
}));

class FakeTrack {
  readyState: "live" | "ended" = "live";
  constructor(public kind: "video" | "audio", public id: string) {}
  stop() { this.readyState = "ended"; }
}
class FakeStream {
  constructor(public tracks: FakeTrack[] = []) {}
  getTracks() { return this.tracks; }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === "video"); }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === "audio"); }
}
let recorders: FakeMediaRecorder[] = [];
let mp4 = true;
class FakeMediaRecorder {
  static isTypeSupported = (m: string) => (mp4 ? m.startsWith("video/mp4") : m.startsWith("video/webm"));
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

let camera: "ok" | "denied" | "pending" = "ok";
const startCamera = vi.fn(async (facing: Facing = "user"): Promise<boolean> => {
  if (camera === "pending") return new Promise<boolean>(() => {});
  if (camera === "denied") {
    useCamera.setState({ on: false, stream: null, error: "denied" });
    return false;
  }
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

const mic = new FakeStream([new FakeTrack("audio", "mic")]);
const fakeSession = {
  active: false,
  walkie: false,
  start: vi.fn(async () => { fakeSession.active = true; return true; }),
  pause: vi.fn(async () => { fakeSession.active = false; }),
  press: vi.fn(() => Promise.resolve()),
  stop: vi.fn(() => Promise.resolve()),
  holdStart: vi.fn(() => Promise.resolve()),
  holdEnd: vi.fn(() => Promise.resolve()),
};
const setWalkie = vi.fn();
const fakeVoice = create(() => ({ status: "off", walkie: false, shootLimited: false, onBreak: false }));
vi.mock("../voice/controller", () => ({
  session: fakeSession,
  setWalkie: (on: boolean) => setWalkie(on),
  micLevel: () => 0,
  micStream: () => (fakeSession.active ? mic : null),
  useVoice: fakeVoice,
}));

const markShot = vi.fn((_id: number) => Promise.resolve());
const fetchScript = vi.fn((_id: number): Promise<ScriptFull | null> => Promise.resolve(null));
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  markShot: (id: number) => markShot(id),
  fetchScript: (id: number) => fetchScript(id),
}));

const saveVideo = vi.fn(async (): Promise<SaveResult> => "shared");
vi.mock("./recorder", async (orig) => ({
  ...(await orig<typeof import("./recorder")>()),
  saveVideo: (...a: unknown[]) => saveVideo(...(a as [])),
}));

const { AppShell } = await import("../../app/AppShell");
const { useCamera } = await import("../camera/camera");
const { useContent } = await import("../content/store");
const { useStage } = await import("../stage/store");
const { useStudio } = await import("../studio/store");
const { currentStep } = await import("../studio/prompter");
const { EMPTY_POCKET, usePocket } = await import("./store");

const script: ScriptFull = {
  id: 7, title: "Моё утро за 30 секунд", status: "ready", duration_sec: 30,
  hook: "Я встаю в шесть — и вот что я делаю первым делом.",
  beats: [
    { label: "кадр 1", show: "Крупно чайник", text: "Ставлю чайник и открываю шторы: свет — мой будильник." },
    { label: "кадр 2", text: "Пять минут на растяжку, пока малыш ещё спит." },
  ],
  cta: "Напиши в комментариях, во сколько встаёшь ты.",
};

const release = vi.fn(() => Promise.resolve());
const wakeRequest = vi.fn(() => Promise.resolve({ release }));
const btn = (name: string) => screen.getByRole("button", { name });
const noBtn = (name: string) => screen.queryByRole("button", { name });
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const tap = async (name: string) => {
  await act(async () => void fireEvent.click(btn(name)));
  await settle();
};
const record = () => tap("Начать запись");
const stop = () => tap("Остановить запись");
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const step = () => currentStep(useStudio.getState().p, useStudio.getState().w.stepStarts);
const dialog = () => screen.queryByRole("alertdialog");

async function open(o: { from?: "task" | null; status?: ScriptFull["status"]; strict?: boolean } = {}) {
  usePocket.setState({ ...EMPTY_POCKET, from: o.from ?? null, startedAt: o.from === "task" ? Date.now() - 60_000 : null });
  useContent.getState().setScript({ ...script, status: o.status ?? "ready" });
  useStage.getState().setScene("shoot");
  const r = render(o.strict ? <StrictMode><AppShell /></StrictMode> : <AppShell />);
  await settle(); // the camera starts
  return r;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
  localStorage.clear();
  vi.clearAllMocks();
  recorders = [];
  mp4 = true;
  camera = "ok";
  fakeSession.active = false;
  saveVideo.mockImplementation(async () => "shared");
  fakeVoice.setState({ status: "off", shootLimited: false, onBreak: false });
  useCamera.setState({ on: false, facing: "user", error: null, stream: null });
  useStage.setState({ toast: null, pocketView: "card" });
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  vi.stubGlobal("MediaStream", FakeStream);
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:take"), revokeObjectURL: vi.fn() });
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: wakeRequest } });
});
afterEach(() => {
  cleanup();
  useStudio.getState().close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("phone recorder: the screen", () => {
  it("opens full screen: the front camera mirrored, the step words at the top, nothing recording, a red circle", async () => {
    await open();
    const rec = screen.getByTestId("phone-recorder");
    expect(screen.queryByTestId("stage")).toBeNull();
    expect(startCamera).toHaveBeenCalledWith("user");
    expect(rec.querySelector("video")!.style.transform).toBe("scaleX(-1)");
    expect(screen.getAllByTestId("pw").map((w) => w.textContent).slice(0, 3)).toEqual(["Я", "встаю", "в"]);
    expect(screen.getAllByTestId("step-seg")).toHaveLength(4);
    expect(screen.getByText("дубль 1")).toBeTruthy();
    expect(screen.getByText("«дальше» · «назад» · «снято» — голосом")).toBeTruthy();
    expect(btn("Начать запись").getAttribute("data-state")).toBe("idle");
    expect(recorders).toHaveLength(0);
    expect(useStudio.getState()).toMatchObject({ open: true, phase: "ready" });
    expect(setWalkie).toHaveBeenLastCalledWith(false);
    expect(fakeSession.start).not.toHaveBeenCalled(); // the microphone waits for the take
  });

  it("until the camera is on, the red circle is disabled (a tap would record nothing)", async () => {
    camera = "pending";
    await open();
    expect((btn("Начать запись") as HTMLButtonElement).disabled).toBe(true);
    act(() => useCamera.setState({ on: true, facing: "user", error: null, stream: new FakeStream([new FakeTrack("video", "cam")]) as unknown as MediaStream }));
    expect((btn("Начать запись") as HTMLButtonElement).disabled).toBe(false);
  });

  it("tapping the text is the next step (the in-frame line shows); ‹ goes back to the start of the step", async () => {
    await open();
    await record();
    fireEvent.click(btn("Следующий шаг"));
    expect(step()).toBe(1);
    expect(screen.getByText("🎬 Крупно чайник")).toBeTruthy();
    const start = useStudio.getState().w.stepStarts[1]!;
    act(() => useStudio.setState({ p: { ...useStudio.getState().p, word: start + 5 } }));
    fireEvent.click(btn("К началу шага"));
    expect(useStudio.getState().p.word).toBe(start);
  });

  it("record → the time runs → stop → «Дубль 1 снят · 0:31», the preview, the buttons; the script is marked shot", async () => {
    await open();
    await record();
    expect(btn("Остановить запись").getAttribute("data-state")).toBe("recording");
    expect(recorders).toHaveLength(1);
    expect(recorders[0]!.stream.tracks.map((t) => t.id)).toEqual(["cam", "mic"]); // the voice session's microphone
    expect(usePocket.getState().recording).toBe(true);
    expect(useStudio.getState().phase).toBe("prompt");
    expect(screen.getByRole("timer").textContent).toBe("0:00");
    await later(31_000);
    expect(screen.getByRole("timer").textContent).toBe("0:31");
    await stop();
    expect(screen.getByText("Дубль 1 снят · 0:31")).toBeTruthy();
    expect(screen.getByTestId("take-preview").getAttribute("src")).toBe("blob:take");
    expect(btn("Сохранить в «Фото»")).toBeTruthy();
    expect(btn("В Instagram")).toBeTruthy();
    expect(btn("Ещё дубль")).toBeTruthy();
    expect(screen.getByText("Сценарий отмечен «снят». Видео — только на твоём телефоне, Lefiria его не хранит.")).toBeTruthy();
    expect(markShot).toHaveBeenCalledWith(7);
    expect(usePocket.getState().recording).toBe(false);
  });

  it("«снято» by voice while recording stops the take", async () => {
    await open();
    await record();
    await later(5000);
    await act(async () => useStudio.getState().command("shot", Date.now()));
    await settle();
    expect(screen.getByText("Дубль 1 снят · 0:05")).toBeTruthy();
    expect(recorders[0]!.state).toBe("inactive");
  });

  it("three minutes → it stops by itself", async () => {
    await open();
    await record();
    await later(180_000);
    await settle();
    expect(screen.getByText("Дубль 1 снят · 3:00")).toBeTruthy();
  });

  it("the app goes to the background while recording → the take stops and is kept", async () => {
    let visibility: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
    await open();
    await record();
    await later(4000);
    visibility = "hidden";
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(screen.getByText("Дубль 1 снят · 0:04")).toBeTruthy();
    visibility = "visible";
  });

  it("record before the camera is on does nothing; a double stop gives one take", async () => {
    camera = "pending";
    await open();
    await record();
    expect(recorders).toHaveLength(0);
    expect(btn("Начать запись")).toBeTruthy();
    cleanup();
    useStudio.getState().close();
    camera = "ok";
    await open();
    await record();
    await later(3000);
    const b = btn("Остановить запись");
    await act(async () => {
      fireEvent.click(b);
      fireEvent.click(b);
    });
    await settle();
    expect(screen.getAllByText("Дубль 1 снят · 0:03")).toHaveLength(1);
    expect(recorders).toHaveLength(1);
    expect(markShot).toHaveBeenCalledTimes(1);
  });

  it("⟲ switches the camera before a take only; while recording there is no such button", async () => {
    await open();
    await tap("Сменить камеру");
    expect(startCamera).toHaveBeenLastCalledWith("environment");
    expect(screen.getByTestId("phone-recorder").querySelector("video")!.style.transform).toBe("");
    await record();
    expect(noBtn("Сменить камеру")).toBeNull();
  });

  it("⟲ while the camera is still starting does nothing: the recorder stays (a start during a start answers false)", async () => {
    startCamera.mockImplementationOnce(() => new Promise<boolean>(() => {})); // the first start is on its way
    startCamera.mockImplementationOnce(async () => false).mockImplementationOnce(async () => false); // as the real camera
    await open();
    await tap("Сменить камеру");
    expect(startCamera).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("phone-recorder")).toBeTruthy();
    expect(useStage.getState().toast).toBeNull();
    startCamera.mockReset();
    startCamera.mockImplementation(startCameraImpl);
  });

  it("the shoot limit: the «Перерыв» line, the steps by tap, the recording goes on; no toast", async () => {
    await open();
    await record();
    act(() => fakeVoice.setState({ shootLimited: true }));
    expect(screen.getByText("Перерыв — шаги листай нажатием на текст")).toBeTruthy();
    fireEvent.click(btn("Следующий шаг"));
    expect(step()).toBe(1);
    expect(btn("Остановить запись")).toBeTruthy();
    expect(useStage.getState().toast).toBeNull();
  });

  it("Wake Lock is taken on open and given back on exit; the camera and the studio close", async () => {
    await open();
    await settle();
    expect(wakeRequest).toHaveBeenCalledWith("screen");
    await tap("Выйти");
    await settle();
    expect(release).toHaveBeenCalled();
    expect(stopCamera).toHaveBeenCalled();
    expect(useStudio.getState().open).toBe(false);
    expect(setWalkie).toHaveBeenLastCalledWith(true); // the profile's walkie-talkie comes back
  });
});

describe("phone recorder: saving the take", () => {
  it("«Сохранить в «Фото»» shared → «Готово» first → «Дело сделано» when it came from the task", async () => {
    await open({ from: "task" });
    await record();
    await later(31_000);
    await stop();
    await tap("Сохранить в «Фото»");
    expect(saveVideo).toHaveBeenCalledWith(expect.objectContaining({ ext: "mp4" }), "lefiria-Моё утро за 30 секунд-дубль-1.mp4");
    const buttons = within(screen.getByTestId("take-saved")).getAllByRole("button").map((b) => b.textContent).filter(Boolean);
    expect(buttons[0]).toBe("Готово");
    await tap("Готово");
    expect(useStage.getState()).toMatchObject({ scene: "task", pocketView: "done" });
    expect(usePocket.getState().done).toContain("reel");
    expect(usePocket.getState().lastMinutes).toBe(2);
    expect(screen.queryByTestId("phone-recorder")).toBeNull();
  });

  it("under StrictMode (its second mount clears the store's origin) «Готово» from the task still goes to «Дело сделано»", async () => {
    await open({ from: "task", strict: true });
    await record();
    await later(2000);
    await stop();
    await tap("Сохранить в «Фото»");
    await tap("Готово");
    expect(useStage.getState()).toMatchObject({ scene: "task", pocketView: "done" });
  });

  it("from today «Готово» goes back to today; ✕ after saving is the same", async () => {
    await open();
    await record();
    await later(2000);
    await stop();
    await tap("В Instagram");
    await tap("Выйти");
    expect(useStage.getState().scene).toBe("today");
    expect(dialog()).toBeNull();
  });

  it("the share sheet closed → no «Готово»; ✕ asks «Видео не сохранено. Выйти без него?»", async () => {
    saveVideo.mockImplementation(async () => "cancelled");
    await open();
    await record();
    await later(2000);
    await stop();
    await tap("Сохранить в «Фото»");
    expect(noBtn("Готово")).toBeNull();
    await tap("Выйти");
    expect(within(dialog()!).getByText("Видео не сохранено. Выйти без него?")).toBeTruthy();
    expect(useStage.getState().scene).toBe("shoot");
  });

  it("downloaded → «Видео в «Загрузках»»; a webm take → the Instagram hint after saving", async () => {
    saveVideo.mockImplementation(async () => "downloaded");
    mp4 = false;
    await open();
    await record();
    await later(2000);
    await stop();
    expect(screen.queryByText("Этот телефон пишет webm — Instagram может не открыть файл")).toBeNull();
    await tap("Сохранить в «Фото»");
    expect(saveVideo).toHaveBeenCalledWith(expect.objectContaining({ ext: "webm" }), "lefiria-Моё утро за 30 секунд-дубль-1.webm");
    expect(screen.getByText("Видео в «Загрузках»")).toBeTruthy();
    expect(screen.getByText("Этот телефон пишет webm — Instagram может не открыть файл")).toBeTruthy();
    expect(btn("Готово")).toBeTruthy();
  });

  it("✕ without a take → the task scene when it came from the task, today otherwise", async () => {
    await open({ from: "task" });
    await tap("Выйти");
    expect(useStage.getState()).toMatchObject({ scene: "task", pocketView: "card" });
    expect(usePocket.getState().done).toEqual([]);
    cleanup();
    await open();
    await tap("Выйти");
    expect(useStage.getState().scene).toBe("today");
  });

  it("an unsaved take: ✕, «Ещё дубль» and a scene change ask first; «Выйти» leaves without it, «Сохранить» saves", async () => {
    await open();
    await record();
    await later(2000);
    await stop();

    await tap("Ещё дубль");
    expect(dialog()).toBeTruthy();
    await act(async () => void fireEvent.click(within(dialog()!).getByRole("button", { name: "Выйти" })));
    await settle();
    expect(screen.getByText("дубль 2")).toBeTruthy();
    expect(useStudio.getState()).toMatchObject({ take: 2, phase: "ready" });
    expect(btn("Начать запись")).toBeTruthy();

    await record();
    await later(2000);
    await stop();
    act(() => useStage.getState().setScene("ration"));
    expect(useStage.getState().scene).toBe("shoot");
    expect(dialog()).toBeTruthy();
    await act(async () => void fireEvent.click(within(dialog()!).getByRole("button", { name: "Сохранить" })));
    await settle();
    expect(saveVideo).toHaveBeenCalledWith(expect.anything(), "lefiria-Моё утро за 30 секунд-дубль-2.mp4");
    expect(useStage.getState().scene).toBe("ration"); // saved, so the change it held goes on
  });
});

describe("«Начать» on the reel task", () => {
  it("loads the card's script, counts the minutes from here and opens the recorder", async () => {
    fetchScript.mockImplementation(async (id) => ({ ...script, id }));
    useStage.setState({ scene: "task" });
    render(<AppShell />);
    await act(async () => useStage.getState().startTask({ kind: "reel", scriptId: 7, title: "pocket.reel.title", why: "pocket.reel.why", params: {} }));
    await settle();
    expect(fetchScript).toHaveBeenCalledWith(7);
    expect(useContent.getState().script?.id).toBe(7);
    expect(usePocket.getState()).toMatchObject({ from: "task", startedAt: Date.now() });
    expect(useStage.getState().scene).toBe("shoot");
    expect(screen.getByTestId("phone-recorder")).toBeTruthy();
  });
});

describe("phone recorder: no recording", () => {
  it("no MediaRecorder → the old prompter and the toast", async () => {
    vi.stubGlobal("MediaRecorder", undefined);
    await open();
    expect(screen.queryByTestId("phone-recorder")).toBeNull();
    expect(screen.getByTestId("stage")).toBeTruthy();
    expect(useStage.getState().toast).toBe("Камера недоступна — покажу текст без записи");
  });

  it("inside Telegram without the system «Поделиться» → the old prompter and a toast that says why (F-4c)", async () => {
    (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: "auth_date=1&hash=aa" } };
    try {
      await open();
      expect(screen.queryByTestId("phone-recorder")).toBeNull();
      expect(screen.getByTestId("stage")).toBeTruthy();
      expect(useStage.getState().toast).toBe("В Telegram на этом телефоне видео не сохранить — покажу текст без записи. Чтобы снять, открой Lefiria в браузере");
    } finally {
      (window as { Telegram?: unknown }).Telegram = undefined;
    }
  });

  it("the camera is refused → the old prompter and the toast", async () => {
    camera = "denied";
    await open();
    expect(screen.queryByTestId("phone-recorder")).toBeNull();
    expect(screen.getByTestId("stage")).toBeTruthy();
    expect(useStage.getState().toast).toBe("Камера недоступна — покажу текст без записи");
    expect(useStudio.getState().open).toBe(false);
  });
});
