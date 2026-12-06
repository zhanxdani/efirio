import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import type { FrameCheck, ScriptFull, TodayView } from "../../types/db";

const startCamera = vi.fn(() => Promise.resolve(true));
type FrameOpts = { aspect?: number; mirror?: boolean };
const captureFrame = vi.fn((_opts?: FrameOpts) => Promise.resolve<Blob | null>(new Blob(["jpeg"])));
vi.mock("../camera/camera", async (orig) => {
  const real = await orig<typeof import("../camera/camera")>();
  return { ...real, startCamera: () => startCamera(), stopCamera: vi.fn(), captureFrame: (o?: FrameOpts) => captureFrame(o) };
});

let level: number | (() => number) = 0.01;
const fakeSession = { active: false, start: vi.fn(() => Promise.resolve(true)), pause: vi.fn(() => Promise.resolve()) };
vi.mock("../voice/controller", () => ({
  session: fakeSession,
  setWalkie: vi.fn(),
  micLevel: () => (typeof level === "function" ? level() : level),
  useVoice: create(() => ({ status: "off", walkie: false, shootLimited: false, onBreak: false })),
}));

const frameCheckAction = vi.fn((_f: Blob, _t: string | null): Promise<FrameCheck> => Promise.resolve(answer));
vi.mock("../../shared/lib/api", async (orig) => ({
  ...(await orig<typeof import("../../shared/lib/api")>()),
  frameCheckAction: (f: Blob, t: string | null) => frameCheckAction(f, t),
}));
vi.mock("../../shared/lib/supabase", () => ({
  supabase: () => ({ auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "tok" } } }) } }),
}));
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  markShot: () => Promise.resolve(),
  fetchScript: () => Promise.resolve(null),
}));

const { ApiError } = await import("../../shared/lib/api");
const { StudioScreen } = await import("./StudioScreen");
const { useStudio } = await import("./store");
const { DEFAULT_STUDIO_SETTINGS } = await import("./settings");
const { useContent } = await import("../content/store");
const { useStage } = await import("../stage/store");
const { useCamera } = await import("../camera/camera");
const { QUIET_LEVEL, SETTLE_MS } = await import("./frameCheck");

const answer: FrameCheck = {
  summary: "Почти идеально! Убери кружку слева — и начинаем.",
  checks: [
    { key: "light", ok: true, note: "Мягкий, с окна сбоку. Лицо не в тени.", cell: 3 },
    { key: "background", ok: false, note: "Кружка в кадре слева внизу.", cell: 7 },
    { key: "face", ok: true, note: "Там, куда смотрят в Reels.", cell: 2 },
  ],
};
const script: ScriptFull = {
  id: 7, title: "Моё утро за 30 секунд", status: "ready", duration_sec: 30,
  hook: "Я встаю в шесть.", cta: "Напиши, во сколько встаёшь ты.",
  beats: [{ label: "кадр 1", text: "Ставлю чайник." }, { label: "кадр 2", text: "Растяжка." }, { label: "кадр 3", text: "Кофе." }],
};
const card = (id: number, status: "ready" | "shot") => ({ id, title: `Сценарий ${id}`, status, duration_sec: 30, topic_id: id });
const todayWith = (third: "ready" | "shot"): TodayView => ({
  day: "2026-12-05",
  topics: [card(7, "ready"), card(2, "shot"), card(3, third)].map((s, i) => ({ id: i + 1, title: `Тема ${i + 1}`, why: "", color: "a" as const, source: "niche" as const, script: s })),
  extra: [], writing: 0, shot: third === "shot" ? 2 : 1, total: 3, stories: [], topicsAt: null,
});

function Harness() {
  const scene = useStage((s) => s.scene);
  return scene === "shoot" ? <StudioScreen walkie={false} /> : <div>план дня</div>;
}
function open(camera: boolean, today: TodayView = todayWith("ready")) {
  useStudio.setState({ settings: { ...DEFAULT_STUDIO_SETTINGS, camera } });
  useContent.getState().setToday(today);
  useContent.getState().setScript(script);
  useStage.getState().setScene("shoot");
  return render(<Harness />);
}
const flush = () => act(async () => {});
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const btn = (name: string | RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  localStorage.clear();
  vi.clearAllMocks();
  level = 0.01;
  frameCheckAction.mockImplementation(() => Promise.resolve(answer));
  startCamera.mockImplementation(() => {
    useCamera.setState({ on: true, error: null, stream: {} as MediaStream });
    return Promise.resolve(true);
  });
  useCamera.setState({ on: false, error: null, stream: null });
  useStudio.setState({ noise: null });
});
afterEach(() => {
  cleanup();
  useStudio.getState().close();
  vi.useRealTimers();
});

describe("«Проверь кадр»", () => {
  it("opens with the camera on and checks one frame: Efi's line, the checks, the noise, pins, tips", async () => {
    open(true);
    await flush();
    await wait(2100);
    expect(captureFrame).toHaveBeenCalledWith({ aspect: 9 / 16, mirror: true });
    expect(frameCheckAction.mock.calls[0]![1]).toBe("tok");
    expect(screen.getByText("Проверь кадр")).toBeTruthy();
    expect(screen.getByText(answer.summary)).toBeTruthy();
    const rows = screen.getAllByTestId("check-row");
    expect(rows.map((r) => r.getAttribute("data-ok"))).toEqual(["true", "false", "true", "true"]);
    expect(rows[0]!.textContent).toContain("Свет");
    expect(rows[0]!.textContent).toContain("✓");
    expect(rows[0]!.textContent).toContain("Мягкий, с окна сбоку. Лицо не в тени.");
    expect(rows[1]!.textContent).toContain("Фон");
    expect(rows[1]!.textContent).toContain("!");
    expect(rows[2]!.textContent).toContain("Лицо в верхней трети");
    expect(rows[3]!.textContent).toContain("Тихо");
    expect(screen.getByTestId("noise-meter")).toBeTruthy();
    const pins = screen.getAllByTestId("pin");
    expect(pins.map((p) => [p.getAttribute("data-cell"), p.getAttribute("data-ok")])).toEqual([["3", "true"], ["7", "false"], ["2", "true"]]);
    expect(pins[0]!.style.left).toBe("83.333%");
    expect(pins[0]!.style.top).toBe("16.667%");
    expect(pins[1]!.style.left).toBe("16.667%");
    expect(pins[1]!.style.top).toBe("83.333%");
    for (const tip of [
      "Поставь телефон вплотную к той стороне экрана, где идёт текст. Камера телефона — на уровне глаз: тогда взгляд почти в объектив.",
      "Не спиной: иначе лицо уйдёт в тень.",
      "Включи «Подсветку лица» — экран станет мягким светом.",
      "Кадры не сохраняются. Эфи смотрит один кадр с камеры ноутбука.",
    ]) expect(screen.getByText(tip)).toBeTruthy();
    expect(useStudio.getState().noise).toBeCloseTo(0.01);
  });

  it("a noisy room says so", async () => {
    level = QUIET_LEVEL + 0.04;
    open(true);
    await flush();
    await wait(2100);
    expect(screen.getByText("Шумно — закрой окно или выключи технику")).toBeTruthy();
    expect(screen.getAllByTestId("check-row")[3]!.getAttribute("data-ok")).toBe("false");
  });

  it("talking during the check does not make the room «Шумно»: the noise is the quiet part between words", async () => {
    let n = 0;
    level = () => (n++ % 2 ? 0.6 : 0.02);
    open(true);
    await flush();
    await wait(2100);
    expect(useStudio.getState().noise).toBeCloseTo(0.02);
    expect(screen.getAllByTestId("check-row")[3]!.getAttribute("data-ok")).toBe("true");
  });

  it("«Начать дубль» works while checking and after a failure; «Ещё раз» checks again; the hourly limit is explained", async () => {
    let fail: (e: unknown) => void = () => {};
    frameCheckAction.mockImplementation(() => new Promise((_r, rej) => (fail = rej)));
    open(true);
    await flush();
    expect((btn("Начать дубль") as HTMLButtonElement).disabled).toBe(false);
    expect(frameCheckAction).not.toHaveBeenCalled(); // the camera settles (exposure) before the first frame
    await wait(SETTLE_MS);
    expect(frameCheckAction).toHaveBeenCalledTimes(1);
    await act(async () => fail(new ApiError("check_failed", "x", 502)));
    expect(screen.getByText("Не получилось проверить")).toBeTruthy();
    frameCheckAction.mockImplementation(() => Promise.reject(new ApiError("rate_limited", "x", 429)));
    fireEvent.click(btn("Ещё раз"));
    await flush();
    expect(frameCheckAction).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Проверок на этот час хватит — попробуй позже")).toBeTruthy();
    fireEvent.click(btn("Начать дубль"));
    expect(useStudio.getState().phase).toBe("prompt");
  });

  it("«Начать дубль» before the first frame: no frame is sent", async () => {
    open(true);
    await flush();
    fireEvent.click(btn("Начать дубль"));
    await wait(2100);
    expect(frameCheckAction).not.toHaveBeenCalled();
    expect(useStudio.getState().phase).toBe("prompt");
  });

  it("the header button opens the check and runs it", async () => {
    open(true);
    await flush();
    fireEvent.click(btn("Начать дубль"));
    frameCheckAction.mockClear();
    fireEvent.click(btn("Проверить кадр"));
    await flush();
    expect(useStudio.getState().phase).toBe("check");
    expect(frameCheckAction).toHaveBeenCalledTimes(1);
  });

  it("no camera: no check, straight to the prompter", async () => {
    startCamera.mockImplementation(() => {
      useCamera.setState({ on: false, error: "denied", stream: null });
      return Promise.resolve(false);
    });
    open(true);
    await flush();
    expect(useStudio.getState().phase).toBe("prompt");
    expect(screen.queryByText("Проверь кадр")).toBeNull();
    expect(frameCheckAction).not.toHaveBeenCalled();
  });
});

describe("«Дубль снят»", () => {
  const done = () => act(() => useStudio.setState({ phase: "done", take: 2, result: { take: 2, totalMs: 34_400, stepMs: [5000, 7000, 9000, 8000, 5000] } }));

  it("the take, each step's time with a bar, the next script and «Ещё дубль»", async () => {
    open(false);
    await flush();
    done();
    expect(screen.getByText("Дубль 2 снят · 0:34")).toBeTruthy();
    const rows = screen.getAllByTestId("take-step");
    expect(rows.map((r) => r.textContent)).toEqual(["✓Хук0:05", "✓Кадр 10:07", "✓Кадр 20:09", "✓Кадр 30:08", "✓Призыв0:05"]);
    expect(screen.getAllByTestId("take-bar").map((b) => b.style.width)).toEqual(["55.556%", "77.778%", "100%", "88.889%", "55.556%"]);
    expect(btn("Следующий: «Сценарий 3» →")).toBeTruthy();
    expect(screen.getByText("Сценарий отмечен «снят». Ролик остался на телефоне — Lefiria видео не хранит")).toBeTruthy();
    fireEvent.click(btn("Ещё дубль"));
    expect(useStudio.getState().take).toBe(3);
    expect(useStudio.getState().phase).toBe("prompt");
  });

  it("all scripts of the day shot: «В план дня» closes the studio", async () => {
    open(false, todayWith("shot"));
    await flush();
    done();
    expect(screen.getByText("Все сценарии дня сняты")).toBeTruthy();
    fireEvent.click(btn("В план дня"));
    expect(useStage.getState().scene).toBe("today");
    expect(screen.getByText("план дня")).toBeTruthy();
    expect(useStudio.getState().open).toBe(false);
  });
});
