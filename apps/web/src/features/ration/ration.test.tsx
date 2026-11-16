import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readRationScene, type Allowance, type RationView } from "../../types/db";
import { useStage } from "../stage/store";
import { SceneView } from "../stage/scenes/SceneView";
import { MemoryChip } from "./MemoryChip";
import { useRation } from "./store";

afterEach(cleanup);

const VIEW: RationView = {
  day: "2026-11-16",
  coaching: true,
  complete: true,
  daily_kcal: 1800,
  eaten: 1775,
  remaining: 25,
  entries: [{ id: 1, name: "Плов", qty: 1, unit: "тарелка", kcal: 650 }, { id: 2, name: "Чай с мёдом", qty: null, unit: null, kcal: 45 }],
  goal: { goal_weight_kg: 62, goal_date: "2026-12-15", weight_kg: 64 },
  weight: { last: 68.4, last_day: "2026-11-16", series: [{ day: "2026-11-10", kg: 69.1 }, { day: "2026-11-16", kg: 68.4 }] },
};
const CHIPS: Allowance = {
  food: "Чипсы", unit: "piece", kcal_per_unit: 10, daily_kcal: 1800, eaten: 1775, remaining: 25, budget: 25, units: 2, verdict: "yes",
};

beforeEach(() => {
  useStage.setState({ scene: "ration", pause: null, inFrame: false });
  useRation.setState({ view: null, allowance: null, status: "idle", profile: null, owner: null });
});

describe("ration scene (SPEC §11.4)", () => {
  it("«Сколько можно чипсов?»: «можно 2 штуки», 12 icons with 2 filled, the fact line and the disclaimer", () => {
    useRation.getState().set(VIEW, CHIPS);
    render(<SceneView />);
    expect(screen.getByLabelText("Можно 2 штуки")).toBeTruthy();
    expect(screen.getByText("2 штуки")).toBeTruthy();
    expect(screen.getByText("Чипсы, около 10 ккал за штуку")).toBeTruthy();
    const icons = screen.getByTestId("unit-grid").querySelectorAll("i");
    expect(icons.length).toBe(12);
    expect([...icons].filter((i) => i.getAttribute("data-yes") === "true").length).toBe(2);
    expect(screen.getByTestId("fact-line").textContent?.replace(/\s/g, " ")).toBe("осталось 25 ккал из 1 800");
    expect(screen.getByText("Плов")).toBeTruthy();
    expect(screen.getByText("−2 кг к 15 декабря")).toBeTruthy();
    expect(screen.getByText("68,4 кг")).toBeTruthy();
    expect(screen.getByTestId("weight-spark")).toBeTruthy();
    expect(screen.getByText("Это не медицинская рекомендация.")).toBeTruthy();
  });

  it("Russian plurals and units: 1 штука, 5 штук, 30 г without icons, «нельзя» with a swap", () => {
    useRation.getState().set(VIEW, { ...CHIPS, units: 1 });
    const { unmount } = render(<SceneView />);
    expect(screen.getByText("1 штука")).toBeTruthy();
    unmount();
    useRation.getState().set(VIEW, { ...CHIPS, units: 5 });
    render(<SceneView />);
    expect(screen.getByText("5 штук")).toBeTruthy();
    cleanup();
    useRation.getState().set(VIEW, { ...CHIPS, unit: "gram", kcal_per_unit: 540, units: 30 });
    render(<SceneView />);
    expect(screen.getByText("30 г")).toBeTruthy();
    expect(screen.queryByTestId("unit-grid")).toBeNull();
    cleanup();
    useRation.getState().set({ ...VIEW, eaten: 1800, remaining: 0 }, { ...CHIPS, units: 0, verdict: "no", remaining: 0, budget: 0 });
    render(<SceneView />);
    expect(screen.getByText("нельзя")).toBeTruthy();
    expect(screen.getByText(/вода, чай или овощи/)).toBeTruthy();
    expect(screen.getByTestId("unit-grid").querySelectorAll('[data-yes="true"]').length).toBe(0);
  });

  it("«В кадре» hides the exact calories and weight (F-14)", () => {
    useStage.setState({ inFrame: true });
    useRation.getState().set(VIEW, CHIPS);
    render(<SceneView />);
    expect(screen.getByTestId("fact-line").textContent).toBe("осталось ••• ккал из •••");
    expect(screen.queryByText("68,4 кг")).toBeNull();
    expect(screen.getByText("••• кг")).toBeTruthy();
    expect(screen.getAllByText("••• ккал").length).toBe(2);
  });

  it("neutral logging (§10.3): no norm, no remainder, no «можно», even if an old count is in memory", () => {
    useRation.getState().set({ ...VIEW, coaching: false, daily_kcal: null, remaining: null, goal: null }, CHIPS);
    render(<SceneView />);
    expect(screen.queryByTestId("allowance")).toBeNull();
    expect(screen.queryByTestId("fact-line")).toBeNull();
    expect(screen.getByTestId("neutral-note").textContent).toMatch(/Вернуть подсчёт можно в настройках/);
    expect(screen.getByText("съедено 1 775 ккал")).toBeTruthy();
  });

  it("an empty profile: «Заполни профиль рациона» and one main button", () => {
    useRation.getState().set({ ...VIEW, complete: false, daily_kcal: null, remaining: null, eaten: 0, entries: [], goal: null });
    render(<SceneView />);
    expect(screen.getByText("Заполни профиль рациона.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Заполнить профиль" })).toBeTruthy();
    expect(screen.getByText("Это не медицинская рекомендация.")).toBeTruthy();
  });
});

describe("memory chip (F-32)", () => {
  it("«рацион · осталось 640 ккал», hidden in neutral mode, «•••» in frame", () => {
    useRation.getState().set({ ...VIEW, eaten: 1160, remaining: 640 });
    const { unmount } = render(<MemoryChip />);
    expect(screen.getByTestId("memory-chip").textContent).toBe("рацион · осталось 640 ккал");
    unmount();
    useStage.setState({ inFrame: true });
    const second = render(<MemoryChip />);
    expect(screen.getByTestId("memory-chip").textContent).toBe("рацион · осталось ••• ккал");
    second.unmount();
    useRation.getState().set({ ...VIEW, coaching: false, remaining: null, daily_kcal: null });
    render(<MemoryChip />);
    expect(screen.queryByTestId("memory-chip")).toBeNull();
  });
});

describe("readRationScene", () => {
  it("accepts the server's scene data and drops a malformed allowance", () => {
    expect(readRationScene({ ration: VIEW, allowance: CHIPS })).toEqual({ ration: VIEW, allowance: CHIPS });
    expect(readRationScene({ ration: VIEW, allowance: { units: 2, unit: "pack" } })?.allowance).toBeNull();
    expect(readRationScene({})).toBeNull();
    expect(readRationScene(null)).toBeNull();
  });
});
