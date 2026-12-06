import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import "../../i18n";
import type { IdeaCard, PlaceCheck, TodayView } from "../../types/db";
import type { Facing } from "../camera/camera";

// «Место» (pocket Efi §7): the rear viewfinder, one frame a second after the camera is on, Efi's look in a sheet.
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => ({ status: "signed_in", userId: "u1" }) }));
vi.mock("../auth/useProfile", () => ({ useProfile: () => ({ data: { timezone: "UTC", assistant_name: "Эфи" } }) }));
vi.mock("../../shared/lib/supabase", () => ({
  supabase: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) } }),
}));

const track = { stop: vi.fn() };
const startCamera = vi.fn(async (facing: Facing = "user"): Promise<boolean> => {
  useCamera.setState({ on: true, facing, error: null, stream: { getTracks: () => [track] } as unknown as MediaStream });
  return true;
});
const stopCamera = vi.fn(() => useCamera.setState({ on: false, stream: null }));
let frames = 0;
const captureFrame = vi.fn(async (_opts?: { aspect?: number; mirror?: boolean }) => new Blob([`frame-${++frames}`], { type: "image/jpeg" }));
vi.mock("../camera/camera", async (orig) => ({
  ...(await orig<typeof import("../camera/camera")>()),
  startCamera: (f?: Facing) => startCamera(f),
  stopCamera: () => stopCamera(),
  captureFrame: (o?: { aspect?: number; mirror?: boolean }) => captureFrame(o),
}));

const photoAction = vi.fn<(action: string, frame: Blob, token: string | null) => Promise<unknown>>();
vi.mock("../../shared/lib/api", async (orig) => ({
  ...(await orig<typeof import("../../shared/lib/api")>()),
  photoAction: (a: string, f: Blob, t: string | null) => photoAction(a, f, t),
}));

const fakeSession = { active: false, pause: vi.fn(async () => { fakeSession.active = false; }) };
const fakeVoice = create(() => ({ status: "off", walkie: false, shootLimited: false, onBreak: false }));
vi.mock("../voice/controller", () => ({ session: fakeSession, useVoice: fakeVoice, micLevel: () => 0 }));

const saveLocation = vi.fn(async (_name: string, _frame: Blob) => {});
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  saveLocation: (n: string, f: Blob) => saveLocation(n, f),
  refreshContent: vi.fn(async () => {}),
  touchSeen: vi.fn(async () => {}),
}));
vi.mock("../ration/store", async (orig) => ({
  ...(await orig<typeof import("../ration/store")>()),
  fetchMealTimes: vi.fn(async () => []),
}));

const { ApiError } = await import("../../shared/lib/api");
const { useCamera } = await import("../camera/camera");
const { useContent } = await import("../content/store");
const { LocationsScene } = await import("../content/ContentScenes");
const { useStage } = await import("../stage/store");
const { EMPTY_POCKET, usePocket } = await import("./store");
const { TaskScene } = await import("./TaskScene");
const { PLACE_SETTLE_MS } = await import("./PlaceView");

const today: TodayView = { day: "2026-12-05", topics: [], extra: [], writing: 0, shot: 0, total: 0, stories: [], topicsAt: null };
const ideaToday: IdeaCard = { id: 1, text: "Что в моей сумке", used_topic_id: null, created_at: "2026-12-05T08:00:00Z" };
const LOOK: PlaceCheck = {
  summary: "У окна мягкий свет: встань к нему лицом. Справа стена без вещей — хороший фон.",
  name: "кухня у окна",
  marks: [{ key: "light", note: "свет отсюда", cell: 3 }, { key: "background", note: "чистый фон", cell: 5 }],
};

const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const btn = (name: string) => screen.getByRole("button", { name });
const tap = async (name: string) => {
  await act(async () => void fireEvent.click(btn(name)));
  await settle();
};

async function open() {
  render(<TaskScene />);
  await settle();
  await tap("Начать");
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-05T12:00:00Z"));
  vi.unstubAllGlobals();
  frames = 0;
  photoAction.mockReset();
  photoAction.mockResolvedValue(LOOK);
  captureFrame.mockClear();
  saveLocation.mockClear();
  stopCamera.mockClear();
  startCamera.mockClear();
  fakeSession.active = false;
  fakeSession.pause.mockClear();
  localStorage.clear();
  usePocket.setState({ ...EMPTY_POCKET });
  useCamera.setState({ on: false, facing: "user", error: null, stream: null });
  useContent.getState().reset();
  useContent.setState({ today, ideas: [ideaToday], locations: [] });
  useStage.setState({ scene: "task", pocketView: "card", pause: null, toast: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("«Место» with the rear camera (pocket Efi §7)", () => {
  it("one frame goes to place_check a second after the camera is on, not mirrored; the marks stand in their cells", async () => {
    fakeSession.active = true;
    await open();
    const vf = screen.getByTestId("rear-viewfinder");
    expect(within(vf).getByText("задняя камера")).toBeTruthy();
    expect(fakeSession.pause).toHaveBeenCalled();
    expect(startCamera).toHaveBeenCalledWith("environment");
    expect(photoAction).not.toHaveBeenCalled();

    await later(PLACE_SETTLE_MS);
    await settle();
    expect(PLACE_SETTLE_MS).toBe(1000);
    expect(photoAction).toHaveBeenCalledTimes(1);
    expect(photoAction.mock.calls[0]![0]).toBe("place_check");
    expect(photoAction.mock.calls[0]![2]).toBe("tok");
    expect(captureFrame.mock.calls[0]![0]?.mirror ?? false).toBe(false);
    expect(within(vf).getByText(LOOK.summary)).toBeTruthy();

    const pins = within(vf).getAllByTestId("rear-pin");
    expect(pins.map((p) => [p.textContent, p.getAttribute("data-cell")])).toEqual([["свет отсюда", "3"], ["чистый фон", "5"]]);
    expect(pins[0]!.style.left).toBe("83.333%");
    expect(pins[0]!.style.top).toBe("16.667%");
    expect(pins[1]!.style.left).toBe("50%");
    expect(pins[1]!.style.top).toBe("50%");
  });

  it("the name field holds Efi's name and can be changed; «Запомнить» saves it with the same frame → «Дело сделано»", async () => {
    await open();
    await later(PLACE_SETTLE_MS);
    await settle();
    const field = screen.getByRole("textbox", { name: "Название места" }) as HTMLInputElement;
    expect(field.value).toBe("кухня у окна");
    await act(async () => void fireEvent.change(field, { target: { value: "кухня у окна справа" } }));
    await tap("Запомнить");
    expect(saveLocation).toHaveBeenCalledTimes(1);
    expect(saveLocation.mock.calls[0]![0]).toBe("кухня у окна справа");
    expect(saveLocation.mock.calls[0]![1]).toBe(photoAction.mock.calls[0]![1]);
    expect(useStage.getState().pocketView).toBe("done");
    expect(screen.getByText("Дело сделано")).toBeTruthy();
    expect(usePocket.getState().done).toContain("place");
    expect(useCamera.getState().on).toBe(false);
  });

  it("«Ещё место» takes a new frame and checks again", async () => {
    await open();
    await later(PLACE_SETTLE_MS);
    await settle();
    photoAction.mockResolvedValueOnce({ summary: "Тут темно. Попробуй у окна.", name: "коридор", marks: [] });
    await tap("Ещё место");
    expect(photoAction).toHaveBeenCalledTimes(2);
    expect(photoAction.mock.calls[1]![1]).not.toBe(photoAction.mock.calls[0]![1]);
    expect(screen.getByText("Тут темно. Попробуй у окна.")).toBeTruthy();
    expect(screen.queryAllByTestId("rear-pin")).toHaveLength(0);
    expect((screen.getByRole("textbox", { name: "Название места" }) as HTMLInputElement).value).toBe("коридор");
  });

  it("too many looks this hour: «Слишком часто — попробуй через пару минут», the viewfinder without marks", async () => {
    photoAction.mockRejectedValue(new ApiError("rate_limited", "too many", 429));
    await open();
    await later(PLACE_SETTLE_MS);
    await settle();
    expect(screen.getByText("Слишком часто — попробуй через пару минут")).toBeTruthy();
    expect(screen.queryAllByTestId("rear-pin")).toHaveLength(0);
    expect(screen.getByTestId("rear-viewfinder")).toBeTruthy();
  });

  it("a failed look: «Не получилось посмотреть. Назови место и сохрани.», and «Запомнить» still works", async () => {
    photoAction.mockRejectedValue(new ApiError("check_failed", "model failed", 502));
    await open();
    await later(PLACE_SETTLE_MS);
    await settle();
    expect(screen.getByText("Не получилось посмотреть. Назови место и сохрани.")).toBeTruthy();
    expect(screen.queryByText(LOOK.summary)).toBeNull();
    expect(btn("Запомнить").hasAttribute("disabled")).toBe(true);
    await act(async () => void fireEvent.change(screen.getByRole("textbox", { name: "Название места" }), { target: { value: "балкон" } }));
    await tap("Запомнить");
    expect(saveLocation.mock.calls[0]![0]).toBe("балкон");
    expect(useStage.getState().pocketView).toBe("done");
  });

  it("✕ goes back to the task card and turns the camera off", async () => {
    await open();
    await later(PLACE_SETTLE_MS);
    await settle();
    await tap("Выйти");
    expect(useStage.getState().pocketView).toBe("card");
    expect(stopCamera).toHaveBeenCalled();
    expect(useCamera.getState().on).toBe(false);
    expect(screen.queryByTestId("rear-viewfinder")).toBeNull();
  });

  it("a look that comes back after ✕ changes nothing", async () => {
    let answer: (v: PlaceCheck) => void = () => {};
    photoAction.mockImplementation(() => new Promise((r) => { answer = r; }));
    await open();
    await later(PLACE_SETTLE_MS);
    await settle();
    await tap("Выйти");
    await act(async () => answer(LOOK));
    await settle();
    expect(screen.queryByText(LOOK.summary)).toBeNull();
    expect(useStage.getState().pocketView).toBe("card");
  });
});

describe("«Найти новое место» in the places scene", () => {
  it("on a phone it opens the rear viewfinder; a saved place closes it", async () => {
    useStage.setState({ scene: "locations" });
    render(<LocationsScene />);
    await tap("Найти новое место");
    expect(screen.getByTestId("rear-viewfinder")).toBeTruthy();
    await later(PLACE_SETTLE_MS);
    await settle();
    await tap("Запомнить");
    expect(saveLocation.mock.calls[0]![0]).toBe("кухня у окна");
    expect(screen.queryByTestId("rear-viewfinder")).toBeNull();
    expect(useStage.getState().scene).toBe("locations");
    expect(useCamera.getState().on).toBe(false);
  });

  it("on a laptop there is no such button", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    useStage.setState({ scene: "locations" });
    render(<LocationsScene />);
    expect(screen.queryByRole("button", { name: "Найти новое место" })).toBeNull();
  });
});
