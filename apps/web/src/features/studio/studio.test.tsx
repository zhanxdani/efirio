import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { ScriptFull, TodayView } from "../../types/db";

// The heavy parts of the shell are stubbed: these tests are about the studio and the switch to it.
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => ({ status: "signed_in" }) }));
vi.mock("../auth/useProfile", () => ({ useProfile: () => ({ data: { walkie_mode: true, assistant_name: "Эфи", timezone: "Asia/Bishkek" } }) }));
vi.mock("../conversation/useHistory", () => ({ useHistory: () => {} }));
vi.mock("../ration/useRationSync", () => ({ useRationSync: () => {} }));
vi.mock("../content/useContentSync", () => ({ useContentSync: () => {} }));
vi.mock("../research/useResearchSync", () => ({ useResearchSync: () => {} }));
vi.mock("../stage/PlanPanel", () => ({ PlanPanel: () => <div>plan</div> }));
vi.mock("../stage/Stage", () => ({ Stage: () => <div data-testid="stage" /> }));
vi.mock("../stage/MenuSheet", () => ({ MenuSheet: () => null }));
vi.mock("../conversation/ConversationPanel", () => ({ ConversationPanel: () => <div>chat</div> }));
vi.mock("../../shared/ui/Sky", () => ({ Sky: () => null }));

let desktop = true;
vi.mock("../../app/useMediaQuery", async (orig) => ({
  ...(await orig<typeof import("../../app/useMediaQuery")>()),
  useMediaQuery: () => desktop,
}));

const startCamera = vi.fn(() => Promise.resolve(true));
const stopCamera = vi.fn();
vi.mock("../camera/camera", async (orig) => ({
  ...(await orig<typeof import("../camera/camera")>()),
  startCamera: () => startCamera(),
  stopCamera: () => stopCamera(),
}));

const fakeSession = {
  active: false,
  walkie: false,
  start: vi.fn(() => Promise.resolve(true)),
  pause: vi.fn(() => Promise.resolve()),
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
  useVoice: fakeVoice,
}));
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  markShot: () => Promise.resolve(),
}));

const { AppShell } = await import("../../app/AppShell");
const { useStudio } = await import("./store");
const { DEFAULT_STUDIO_SETTINGS } = await import("./settings");
const { useContent } = await import("../content/store");
const { useStage } = await import("../stage/store");
const { useCamera } = await import("../camera/camera");

const script: ScriptFull = {
  id: 7, title: "Моё утро за 30 секунд", status: "ready", duration_sec: 30,
  hook: "Я встаю в шесть — и вот что я делаю первым делом.",
  beats: [
    { label: "кадр 1", show: "Крупно чайник", text: "Ставлю чайник и открываю шторы: свет — мой будильник." },
    { label: "кадр 2", text: "Пять минут на растяжку, пока малыш ещё спит." },
    { label: "кадр 3", text: "Кофе и план на день — три пункта, не больше." },
  ],
  cta: "Напиши в комментариях, во сколько встаёшь ты.",
};
const card = (id: number, status: "ready" | "shot") => ({ id, title: `Сценарий ${id}`, status, duration_sec: 30, topic_id: id });
const today: TodayView = {
  day: "2026-12-05",
  topics: [1, 2, 3].map((i) => ({ id: i, title: `Тема ${i}`, why: "", color: "a" as const, source: "niche" as const, script: card(i === 1 ? 7 : i, i === 2 ? "shot" : "ready") })),
  extra: [],
  writing: 0,
  shot: 1,
  total: 3, stories: [], topicsAt: null,
};

const release = vi.fn(() => Promise.resolve());
const exitFullscreen = vi.fn(() => Promise.resolve());

function openStudio(settings: Partial<typeof DEFAULT_STUDIO_SETTINGS> = {}) {
  useStudio.setState({ settings: { ...DEFAULT_STUDIO_SETTINGS, camera: false, ...settings } });
  useContent.getState().setToday(today);
  useContent.getState().setScript(script);
  useStage.getState().setScene("shoot");
  return render(<AppShell />);
}
const key = (code: string, target: Element | Window = window) => act(() => void fireEvent.keyDown(target, { code, key: code }));
const word = () => useStudio.getState().p.word;
const btn = (name: string) => screen.getByRole("button", { name });

beforeEach(() => {
  desktop = true;
  localStorage.clear();
  vi.clearAllMocks();
  fakeSession.active = false;
  fakeVoice.setState({ status: "off", shootLimited: false, onBreak: false });
  useCamera.setState({ on: false, error: null, stream: null });
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request: vi.fn(() => Promise.resolve({ release })) } });
  Object.defineProperty(document, "fullscreenElement", { configurable: true, value: null });
  document.exitFullscreen = exitFullscreen;
});
afterEach(() => {
  cleanup();
  useStudio.getState().close();
});

describe("laptop studio screen", () => {
  it("replaces the three columns on a laptop when the shoot scene has a script", async () => {
    openStudio();
    await act(async () => {}); // microphone changes are queued
    expect(screen.getByTestId("studio")).toBeTruthy();
    expect(screen.queryByTestId("stage")).toBeNull();
    expect(useStudio.getState().open).toBe(true);
    expect(useStudio.getState().script?.id).toBe(7);
    expect(setWalkie).toHaveBeenLastCalledWith(false);
    expect(fakeSession.start).toHaveBeenCalled(); // the mic is on by default
  });

  it("the header: today's count and every switch", () => {
    openStudio();
    expect(screen.getByText("Студия · снимаем сегодня 1 из 3")).toBeTruthy();
    expect(btn("Зоны Reels").getAttribute("aria-pressed")).toBe("false");
    expect(btn("Подсветка лица").getAttribute("aria-pressed")).toBe("false");
    expect(btn("Камера").getAttribute("aria-pressed")).toBe("false");
    expect(btn("Микрофон").getAttribute("aria-pressed")).toBe("true");
    expect(btn("Телефон: справа")).toBeTruthy();
    expect(btn("Проверить кадр")).toBeTruthy();
    expect(btn("Во весь экран")).toBeTruthy();
    expect(btn("Выйти")).toBeTruthy();
  });

  it("the prompter goes to the phone's side, the mirror to the other", () => {
    openStudio();
    const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(screen.getByTestId("mirror"), screen.getByTestId("prompter"))).toBe(true);
    fireEvent.click(btn("Телефон: справа"));
    expect(useStudio.getState().settings.phoneSide).toBe("left");
    expect(before(screen.getByTestId("prompter"), screen.getByTestId("mirror"))).toBe(true);
    expect(btn("Телефон: слева")).toBeTruthy();
  });

  it("Reels zones over the mirror; the face light on the whole screen", () => {
    openStudio();
    expect(screen.queryByTestId("reels-zones")).toBeNull();
    fireEvent.click(btn("Зоны Reels"));
    expect(screen.getByTestId("reels-zones").textContent).toContain("здесь кнопки Reels — важное держи выше");
    expect(btn("Зоны Reels").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("studio").classList.contains("studio-glow")).toBe(false);
    fireEvent.click(btn("Подсветка лица"));
    expect(screen.getByTestId("studio").classList.contains("studio-glow")).toBe(true);
  });

  it("the prompter: read words, the current word, step labels, the in-frame line and the step bar", () => {
    openStudio();
    act(() => useStudio.setState({ p: { ...useStudio.getState().p, word: 14 } }));
    const words = screen.getAllByTestId("pw");
    expect(words.length).toBe(43);
    expect(words.slice(0, 14).every((w) => w.classList.contains("read"))).toBe(true);
    expect(words[14]!.classList.contains("current")).toBe(true);
    expect(words[14]!.textContent).toBe("открываю");
    expect(words[15]!.classList.contains("read")).toBe(false);
    for (const l of ["ХУК", "КАДР 1", "КАДР 3", "ПРИЗЫВ"]) expect(screen.getByText(l)).toBeTruthy();
    expect(screen.getByText("🎬 Крупно чайник")).toBeTruthy();
    const segs = screen.getAllByTestId("step-seg").map((s) => s.getAttribute("data-state"));
    expect(segs).toEqual(["done", "current", "todo", "todo", "todo"]);
    expect(screen.getByText("дубль 1")).toBeTruthy();
  });

  it("the status line follows the state", () => {
    openStudio();
    expect(screen.getByText("Говори — текст пойдёт за тобой")).toBeTruthy();
    expect(screen.getByText("Эфи молчит, пока идёт дубль")).toBeTruthy();
    expect(screen.getByText("пробел — пауза · ← → шаги · ↑ ↓ темп")).toBeTruthy();
    act(() => useStudio.getState().togglePause());
    expect(screen.getByText("Пауза")).toBeTruthy();
    act(() => useStudio.getState().togglePause());
    fireEvent.click(btn("Микрофон"));
    expect(screen.getByText("Микрофон выключен — текст идёт сам")).toBeTruthy();
    fireEvent.click(btn("Микрофон"));
    act(() => fakeVoice.setState({ shootLimited: true }));
    expect(screen.getByText("Голосовые команды на сегодня закончились — листай клавишами")).toBeTruthy();
    act(() => fakeVoice.setState({ shootLimited: false, onBreak: true }));
    expect(screen.getByText("Lefiria на перерыве — текст идёт за голосом, шаги листай клавишами")).toBeTruthy();
    act(() => fakeVoice.setState({ onBreak: false }));
  });

  it("keys: arrows and the clicker's pages move steps, space pauses, up/down set the pace, Esc pauses", () => {
    openStudio();
    key("ArrowRight");
    expect(word()).toBe(11);
    key("PageDown");
    expect(word()).toBe(19);
    key("ArrowLeft"); // within the first words of a step: to the previous one
    expect(word()).toBe(11);
    key("PageUp");
    expect(word()).toBe(0);
    key("Space");
    expect(useStudio.getState().paused).toBe(true);
    key("Space");
    expect(useStudio.getState().paused).toBe(false);
    key("ArrowUp");
    expect(useStudio.getState().settings.mult).toBeCloseTo(1.1);
    key("ArrowDown");
    expect(useStudio.getState().settings.mult).toBeCloseTo(1);
    key("Escape");
    expect(useStudio.getState().paused).toBe(true);
  });

  it("keys typed into a field are left alone", () => {
    openStudio();
    const input = document.createElement("input");
    document.body.appendChild(input);
    key("ArrowRight", input);
    key("Space", input);
    expect(word()).toBe(0);
    expect(useStudio.getState().paused).toBe(false);
    input.remove();
  });

  it("a pause turns the microphone off; going on turns it on again", async () => {
    openStudio();
    await act(async () => {});
    fakeSession.active = true;
    key("Space");
    await act(async () => {});
    expect(fakeSession.pause).toHaveBeenCalledTimes(1);
    fakeSession.active = false;
    fakeSession.start.mockClear();
    key("Space");
    await act(async () => {});
    expect(fakeSession.start).toHaveBeenCalledTimes(1);
  });

  it("the session pausing by itself (60 s of silence, hidden tab) pauses the take", () => {
    openStudio();
    act(() => fakeVoice.setState({ status: "paused" }));
    expect(useStudio.getState().paused).toBe(true);
  });

  it("«Выйти»: back to the plan, everything the studio took is given back", async () => {
    openStudio();
    await act(async () => {}); // the wake lock request resolves
    Object.defineProperty(document, "fullscreenElement", { configurable: true, value: document.body });
    fireEvent.click(btn("Выйти"));
    await act(async () => {});
    expect(useStage.getState().scene).toBe("today");
    expect(useStudio.getState().open).toBe(false);
    expect(stopCamera).toHaveBeenCalled();
    expect(setWalkie).toHaveBeenLastCalledWith(true);
    expect(release).toHaveBeenCalled();
    expect(exitFullscreen).toHaveBeenCalled();
    expect(screen.queryByTestId("studio")).toBeNull();
  });

  it("a camera answer that comes after the studio closed and opened again changes nothing in the new studio", async () => {
    // StrictMode's second mount, or a quick exit and «Начать съёмку»: the first start is overtaken and answers false
    const answers: ((ok: boolean) => void)[] = [];
    const later = () => new Promise<boolean>((r) => void answers.push(r));
    startCamera.mockImplementationOnce(later).mockImplementationOnce(later);
    openStudio({ camera: true }).unmount();
    openStudio({ camera: true });
    expect(useStudio.getState().phase).toBe("check");
    await act(async () => answers[0]!(false));
    expect(useStudio.getState().phase).toBe("check");
  });

  it("no microphone access: an explanation, and the text goes by itself", () => {
    openStudio();
    act(() => {
      useStudio.getState().setSetting("mic", false);
      useStudio.setState({ micBlocked: true });
    });
    expect(screen.getByText("Нет доступа к микрофону — текст идёт сам")).toBeTruthy();
    act(() => useStudio.getState().frame(1, 0, Date.now()));
    expect(word()).toBeGreaterThan(0);
  });

  it("the camera: off shows «Камера выключена» and «Включить»; on, the mirror plays the stream", () => {
    openStudio();
    expect(screen.getByText("Камера выключена")).toBeTruthy();
    fireEvent.click(btn("Включить"));
    expect(useStudio.getState().settings.camera).toBe(true);
    expect(startCamera).toHaveBeenCalled();
    const stream = {} as MediaStream;
    act(() => useCamera.setState({ on: true, stream }));
    const video = screen.getByTestId("mirror").querySelector("video")!;
    expect(video.srcObject).toBe(stream);
    expect(screen.getByText("Зеркало · не записывается")).toBeTruthy();
  });

  it("inside Telegram a wide window is still the phone: no studio, the studio lives in a browser (F-4c)", () => {
    (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: "auth_date=1&hash=aa" } };
    try {
      openStudio();
      expect(screen.queryByTestId("studio")).toBeNull();
      expect(document.documentElement.classList.contains("app-fixed")).toBe(false);
    } finally {
      (window as { Telegram?: unknown }).Telegram = undefined;
    }
  });

  it("a window narrower than 1024 px goes back to the phone shoot scene with the same script", () => {
    const { rerender } = openStudio();
    desktop = false;
    rerender(<AppShell />);
    expect(screen.queryByTestId("studio")).toBeNull();
    expect(screen.getByTestId("stage")).toBeTruthy();
    expect(useStage.getState().scene).toBe("shoot");
    expect(useContent.getState().script?.id).toBe(7);
    expect(useStudio.getState().open).toBe(false);
  });
});
