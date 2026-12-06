import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { create } from "zustand";
import "../../i18n";
import type { FoodPhotoResult, IdeaCard, RationView, TodayView } from "../../types/db";
import type { Facing } from "../camera/camera";

// «Еда» (pocket Efi §8): the rear viewfinder with a shutter; the server logs the dishes and sends the new ration.
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => ({ status: "signed_in", userId: "u1" }) }));
vi.mock("../auth/useProfile", () => ({ useProfile: () => ({ data: { timezone: "UTC", assistant_name: "Эфи" } }) }));
vi.mock("../../shared/lib/supabase", () => ({
  supabase: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) } }),
}));

const startCamera = vi.fn(async (facing: Facing = "user"): Promise<boolean> => {
  useCamera.setState({ on: true, facing, error: null, stream: { getTracks: () => [] } as unknown as MediaStream });
  return true;
});
const stopCamera = vi.fn(() => useCamera.setState({ on: false, stream: null }));
let frames = 0;
const captureFrame = vi.fn(async (_opts?: { aspect?: number; mirror?: boolean }) => new Blob([`plate-${++frames}`], { type: "image/jpeg" }));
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

vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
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
const { useRation } = await import("../ration/store");
const { useStage } = await import("../stage/store");
const { EMPTY_POCKET, usePocket } = await import("./store");
const { TaskScene } = await import("./TaskScene");

const today: TodayView = { day: "2026-12-05", topics: [], extra: [], writing: 0, shot: 0, total: 0, stories: [], topicsAt: null };
const ideaToday: IdeaCard = { id: 1, text: "Что в моей сумке", used_topic_id: null, created_at: "2026-12-05T08:00:00Z" };
const ration = (over: Partial<RationView> = {}): RationView => ({
  day: "2026-12-05", coaching: true, complete: true, daily_kcal: 1900, eaten: 740, remaining: 1160, entries: [], goal: null,
  weight: { last: null, last_day: null, series: [] }, ...over,
});
const PLOV = { id: 31, name: "Плов с овощами", qty: 300, unit: "г", kcal: 520 };
const answer = (over: Partial<FoodPhotoResult> = {}): FoodPhotoResult => ({
  items: [PLOV], ration: ration({ eaten: 1260, remaining: 640, entries: [PLOV] }), soft: false, ...over,
});

const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const btn = (name: string) => screen.getByRole("button", { name });
const tap = async (name: string) => {
  await act(async () => void fireEvent.click(btn(name)));
  await settle();
};

async function open() {
  render(<TaskScene />);
  await settle();
  expect(screen.getByRole("heading").textContent).toMatch(/обед/i);
  await tap("Начать");
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-05T12:30:00Z"));
  frames = 0;
  photoAction.mockReset();
  photoAction.mockResolvedValue(answer());
  captureFrame.mockClear();
  stopCamera.mockClear();
  localStorage.clear();
  usePocket.setState({ ...EMPTY_POCKET });
  useCamera.setState({ on: false, facing: "user", error: null, stream: null });
  useContent.getState().reset();
  useContent.setState({ today, ideas: [ideaToday], locations: [{ id: 1, name: "Кухня", note: null, photo_url: null }] });
  useRation.getState().reset();
  useRation.getState().set(ration());
  useStage.setState({ scene: "task", pocketView: "card", pause: null, toast: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("«Еда» by photo (pocket Efi §8)", () => {
  it("the shutter sends one frame to food_photo; the sheet lists the dishes, «осталось»; the ration store takes the answer", async () => {
    await open();
    const vf = screen.getByTestId("rear-viewfinder");
    expect(within(vf).getByText("тарелку целиком, сверху")).toBeTruthy();
    expect(photoAction).not.toHaveBeenCalled();

    await tap("Сфотографировать");
    expect(photoAction).toHaveBeenCalledTimes(1);
    expect(photoAction.mock.calls[0]![0]).toBe("food_photo");
    expect(photoAction.mock.calls[0]![2]).toBe("tok");
    expect(captureFrame.mock.calls[0]![0]?.mirror ?? false).toBe(false);

    const sheet = screen.getByTestId("food-sheet");
    expect(within(sheet).getByText("Записала в рацион")).toBeTruthy();
    expect(within(sheet).getByText("Плов с овощами")).toBeTruthy();
    expect(within(sheet).getByText("≈ 520 ккал · порция 300 г")).toBeTruthy();
    expect(within(sheet).getByText("осталось 640 ккал")).toBeTruthy();
    expect(within(sheet).queryByText(/кормлени/)).toBeNull();
    expect(useRation.getState().view?.remaining).toBe(640);
    expect(useRation.getState().view?.entries).toEqual([PLOV]);

    await tap("Готово");
    expect(useStage.getState().pocketView).toBe("done");
    expect(screen.getByText("Дело сделано")).toBeTruthy();
    expect(usePocket.getState().done).toContain("food");
    expect(useCamera.getState().on).toBe(false);
  });

  it("several dishes are listed one by one; a dish without grams shows only its calories", async () => {
    photoAction.mockResolvedValue(answer({ items: [PLOV, { id: 32, name: "Чай с сахаром", qty: null, unit: null, kcal: 40 }] }));
    await open();
    await tap("Сфотографировать");
    const sheet = screen.getByTestId("food-sheet");
    expect(within(sheet).getAllByTestId("food-item")).toHaveLength(2);
    expect(within(sheet).getByText("≈ 40 ккал")).toBeTruthy();
  });

  it("«Поправить» opens the ration scene", async () => {
    await open();
    await tap("Сфотографировать");
    await tap("Поправить");
    expect(useStage.getState().scene).toBe("ration");
    expect(usePocket.getState().done).toContain("food");
  });

  it("without coaching: neither «осталось» nor a norm", async () => {
    photoAction.mockResolvedValue(answer({ ration: ration({ coaching: false, daily_kcal: null, remaining: null, entries: [PLOV] }) }));
    await open();
    await tap("Сфотографировать");
    const sheet = screen.getByTestId("food-sheet");
    expect(within(sheet).queryByText(/осталось/)).toBeNull();
    expect(within(sheet).queryByText(/норм/)).toBeNull();
    expect(within(sheet).getByText("Плов с овощами")).toBeTruthy();
  });

  it("soft mode: no «осталось»", async () => {
    photoAction.mockResolvedValue(answer({ soft: true }));
    await open();
    await tap("Сфотографировать");
    expect(within(screen.getByTestId("food-sheet")).queryByText(/осталось/)).toBeNull();
  });

  it("soft mode: the server's answer has no norm; the ration scene's own view is not replaced by it", async () => {
    photoAction.mockResolvedValue(answer({ soft: true, ration: ration({ daily_kcal: null, remaining: null, entries: [PLOV] }) }));
    await open();
    await tap("Сфотографировать");
    expect(within(screen.getByTestId("food-sheet")).queryByText(/осталось/)).toBeNull();
    expect(useRation.getState().view?.daily_kcal).toBe(1900); // the gentle mode does not touch the ration (§10.3)
  });

  it("no food in the frame: «Не вижу еды. Сфоткай тарелку сверху.», and the viewfinder again", async () => {
    photoAction.mockRejectedValueOnce(new ApiError("not_food", "no food", 422));
    await open();
    await tap("Сфотографировать");
    expect(screen.getByText("Не вижу еды. Сфоткай тарелку сверху.")).toBeTruthy();
    expect(screen.queryByTestId("food-sheet")).toBeNull();
    expect(useRation.getState().view?.remaining).toBe(1160);
    await tap("Сфотографировать");
    expect(photoAction).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("food-sheet")).toBeTruthy();
  });

  it("too many photos this hour: «Слишком часто — попробуй через пару минут»", async () => {
    photoAction.mockRejectedValueOnce(new ApiError("rate_limited", "too many", 429));
    await open();
    await tap("Сфотографировать");
    expect(screen.getByText("Слишком часто — попробуй через пару минут")).toBeTruthy();
    expect(screen.queryByTestId("food-sheet")).toBeNull();
  });

  it("✕ before a photo goes back to the task card, the camera off", async () => {
    await open();
    await tap("Выйти");
    expect(useStage.getState().pocketView).toBe("card");
    expect(useCamera.getState().on).toBe(false);
  });
});
