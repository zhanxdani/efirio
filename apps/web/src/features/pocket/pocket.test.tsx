import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import type { IdeaCard, LocationCard, ScriptCard, StoryCard, TodayView } from "../../types/db";

const touchSeen = vi.fn(async () => {});
const fetchTts = vi.fn();
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => ({ status: "signed_in", userId: "u1" }) }));
vi.mock("../auth/useProfile", () => ({ useProfile: () => ({ data: { timezone: "UTC", assistant_name: "Эфи" } }) }));
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  touchSeen,
  refreshContent: vi.fn(async () => {}),
}));
vi.mock("../ration/store", async (orig) => ({
  ...(await orig<typeof import("../ration/store")>()),
  fetchMealTimes: vi.fn(async () => []),
}));
vi.mock("../../shared/lib/api", async (orig) => ({ ...(await orig<typeof import("../../shared/lib/api")>()), fetchTts }));

const { useContent, refreshContent } = await import("../content/store");
const { useRation, localDay } = await import("../ration/store");
const { useStage } = await import("../stage/store");
const { useVoice } = await import("../voice/controller");
const { EMPTY_POCKET, usePocket, RETURN_AFTER_MS } = await import("./store");
const { TaskScene } = await import("./TaskScene");
const { usePocketLifecycle } = await import("./usePocketLifecycle");

const DAY = localDay(new Date(), "UTC");
const script = (status: ScriptCard["status"], id = 5): ScriptCard => ({ id, title: "Мой завтрак за 5 минут", status, duration_sec: 30, topic_id: 1 });
function today(o: { scripts?: ScriptCard[]; stories?: StoryCard[] } = {}): TodayView {
  const scripts = o.scripts ?? [];
  return {
    day: DAY,
    topics: scripts.map((s, i) => ({ id: i + 1, title: `Тема ${i + 1}`, why: "", color: "a" as const, source: "niche" as const, script: s })),
    extra: [], writing: 0, shot: scripts.filter((s) => s.status === "shot").length, total: scripts.length,
    stories: o.stories ?? [], topicsAt: null,
  };
}
const oldIdea: IdeaCard = { id: 1, text: "старая идея", used_topic_id: null, created_at: "2026-01-01T10:00:00Z" };
const freshIdea: IdeaCard = { id: 2, text: "новая", used_topic_id: null, created_at: new Date().toISOString() };
const place: LocationCard = { id: 1, name: "кухня", note: null, photo_url: null };

function setData(o: { today?: TodayView | null; ideas?: IdeaCard[] | null; locations?: LocationCard[] | null }) {
  useContent.setState({
    today: o.today === undefined ? today() : o.today,
    ideas: o.ideas === undefined ? [freshIdea] : o.ideas,
    locations: o.locations === undefined ? [place] : o.locations,
  });
}

let visibility: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
const setVisible = (v: DocumentVisibilityState) => act(() => {
  visibility = v;
  document.dispatchEvent(new Event("visibilitychange"));
});

beforeEach(() => {
  localStorage.clear();
  useContent.getState().reset();
  useRation.setState({ view: null });
  usePocket.setState({ ...EMPTY_POCKET, lastMinutes: null });
  useStage.setState({ scene: "task", pocketView: "card" });
  useVoice.setState({ status: "off" });
  touchSeen.mockClear();
  fetchTts.mockClear();
  visibility = "visible";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the task scene", () => {
  it("shows the reel task: kicker, heading, why, chips, «Начать», «другое дело», the quiet line; no sound", () => {
    setData({ today: today({ scripts: [script("ready")] }), ideas: [oldIdea] });
    render(<TaskScene />);
    expect(screen.getByText("Дело на 10 минут")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Сними ролик «Мой завтрак за 5 минут»" })).toBeTruthy();
    expect(screen.getByText("Сценарий на 30 секунд готов. Два дубля как раз уложатся в 10 минут.")).toBeTruthy();
    expect(screen.getByText("~10 минут")).toBeTruthy();
    expect(screen.getByText("суфлёр поверх камеры")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Начать" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "другое дело" })).toBeTruthy();
    expect(screen.getByText("Эфи молчит, пока не нажмёшь: малыш спит.")).toBeTruthy();
    expect(fetchTts).not.toHaveBeenCalled();
    expect(usePocket.getState().offered).toEqual(["reel"]);
  });

  it("«другое дело» shows the next one in order; a single task has no such button", () => {
    setData({ today: today({ scripts: [script("ready")] }), ideas: [oldIdea] });
    render(<TaskScene />);
    fireEvent.click(screen.getByRole("button", { name: "другое дело" }));
    expect(screen.getByRole("heading", { name: "Надиктуй идею в копилку" })).toBeTruthy();
    expect(screen.getByText("В копилке 1 идея. Ночью я сделаю из них темы на завтра.")).toBeTruthy();
    expect(usePocket.getState().offered).toEqual(["reel", "idea"]);
    cleanup();
    setData({ today: today({ scripts: [script("ready")] }) });
    render(<TaskScene />);
    expect(screen.queryByRole("button", { name: "другое дело" })).toBeNull();
  });

  it("a meal logged from the task scene is not offered again: the meal times are read again when the card comes back", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${DAY}T12:30:00Z`)); // lunch in the profile's zone (UTC)
    const { fetchMealTimes } = await import("../ration/store");
    const meals = vi.mocked(fetchMealTimes);
    meals.mockReset();
    meals.mockResolvedValueOnce([]).mockResolvedValue([`${DAY}T12:31:00Z`]);
    setData({});
    useRation.setState({
      view: {
        day: DAY, coaching: true, complete: true, daily_kcal: 1800, eaten: 0, remaining: 1800, entries: [], goal: null,
        weight: { last: null, last_day: null, series: [] },
      },
    });
    render(<TaskScene />);
    expect(await screen.findByRole("heading", { name: "Запиши обед" })).toBeTruthy();
    // the plate is shot and logged on the food screen; «Готово» → «Дело сделано» → «Ещё дело»
    act(() => {
      usePocket.getState().finish("food", Date.now());
      useStage.getState().setPocketView("done");
    });
    fireEvent.click(screen.getByRole("button", { name: "Ещё дело" }));
    expect(await screen.findByText("На сегодня всё. Отдохни.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Запиши обед" })).toBeNull();
    meals.mockReset();
    meals.mockResolvedValue([]);
  });

  it("while data loads: a placeholder without buttons, not «На сегодня всё»", () => {
    setData({ ideas: null });
    render(<TaskScene />);
    expect(screen.getByTestId("task-loading")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("На сегодня всё. Отдохни.")).toBeNull();
  });

  it("cold start on the task scene: today, the idea box and the places are read once the profile is known", () => {
    // the app opens on «task» before the profile (its time zone) has come: the content owner is not set yet
    const refresh = vi.mocked(refreshContent);
    refresh.mockClear();
    const full = () => refresh.mock.calls.filter(([w]) => w.includes("ideas") && w.includes("locations")).length;
    render(<TaskScene />);
    const before = full();
    act(() => useContent.setState({ owner: { userId: "u1", timezone: "UTC" } }));
    expect(full()).toBe(before + 1);
  });

  it("nothing fits → «На сегодня всё», what was done today and the idea hint", () => {
    setData({ today: today({ scripts: [script("shot")], stories: [{ id: 1, n: 1, show: "", text: "т", status: "shot" }] }) });
    render(<TaskScene />);
    expect(screen.getByText("На сегодня всё. Отдохни.")).toBeTruthy();
    expect(screen.getByText(/Ролики сняты\. Сторис готовы\. Завтра утром будут новые темы\./)).toBeTruthy();
    expect(screen.getByText("Придёт идея — скажи «Эфи, запомни идею».")).toBeTruthy();
  });

  it("«Начать» starts the task (the minutes are counted from here)", () => {
    setData({ today: today({ scripts: [script("ready")] }) });
    render(<TaskScene />);
    fireEvent.click(screen.getByRole("button", { name: "Начать" }));
    expect(usePocket.getState().startedAt).not.toBeNull();
    expect(usePocket.getState().from).toBe("task");
  });
});

describe("«Дело сделано»", () => {
  function done(minutes: number) {
    setData({ today: { ...today({ scripts: [script("shot", 5), script("ready", 6), script("ready", 7)] }) }, ideas: [oldIdea] });
    usePocket.setState({ day: DAY, offered: ["reel", "idea"], done: ["reel"], lastMinutes: minutes });
    useStage.setState({ pocketView: "done" });
    render(<TaskScene />);
  }

  it("shows the minutes, the reels of the day and ticks only for today's offered tasks", () => {
    done(7);
    expect(screen.getByText("Дело сделано")).toBeTruthy();
    expect(screen.getByText("Готово.")).toBeTruthy();
    expect(screen.getByText("7 мин")).toBeTruthy();
    expect(screen.getByText("ушло из 10")).toBeTruthy();
    expect(screen.getByText("1 из 3")).toBeTruthy();
    expect(screen.getByText("роликов за день")).toBeTruthy();
    const items = screen.getAllByTestId("done-item");
    expect(items.map((i) => [i.textContent, i.getAttribute("data-done")])).toEqual([
      ["Ролик по сценарию дня", "true"],
      ["Идея в копилку", "false"],
    ]);
  });

  it("over 10 minutes it is just «{N} мин» (design §9), without «ушло из 10» or «не успела»", () => {
    done(14);
    expect(screen.getByText("14 мин")).toBeTruthy();
    expect(screen.queryByText("ушло из 10")).toBeNull();
    expect(screen.queryByText(/не успела/)).toBeNull();
  });

  it("«Ещё дело» → the next task card; «Хватит на сегодня» → rest and enough for today", () => {
    done(12);
    fireEvent.click(screen.getByRole("button", { name: "Ещё дело" }));
    expect(screen.getByRole("heading", { name: "Сними ролик «Мой завтрак за 5 минут»" })).toBeTruthy();
    cleanup();
    done(12);
    fireEvent.click(screen.getByRole("button", { name: "Хватит на сегодня" }));
    expect(screen.getByText("Хорошо, остальное подождёт. Отдохни.")).toBeTruthy();
    expect(usePocket.getState().isEnough(DAY)).toBe(true);
  });
});

describe("usePocketLifecycle", () => {
  it("on a phone: start → the task scene and touch_seen", () => {
    useStage.setState({ scene: "today" });
    renderHook(() => usePocketLifecycle());
    expect(useStage.getState().scene).toBe("task");
    expect(touchSeen).toHaveBeenCalled();
  });

  it("after «Хватит на сегодня» the start shows today", () => {
    usePocket.getState().enough(DAY);
    useStage.setState({ scene: "camera" });
    renderHook(() => usePocketLifecycle());
    expect(useStage.getState().scene).toBe("today");
  });

  it("on a laptop the scene does not change", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    useStage.setState({ scene: "ration" });
    renderHook(() => usePocketLifecycle());
    expect(useStage.getState().scene).toBe("ration");
  });

  it("back after 31 minutes in the background → task; after 29 → no; on the shoot scene → no", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = new Date(`${DAY}T12:00:00Z`).getTime();
    vi.setSystemTime(t0);
    renderHook(() => usePocketLifecycle());

    act(() => useStage.getState().setScene("ration"));
    setVisible("hidden");
    vi.setSystemTime(t0 + 29 * 60_000);
    setVisible("visible");
    expect(useStage.getState().scene).toBe("ration");

    setVisible("hidden");
    vi.setSystemTime(t0 + 29 * 60_000 + RETURN_AFTER_MS + 60_000);
    setVisible("visible");
    expect(useStage.getState().scene).toBe("task");

    act(() => useStage.setState({ scene: "shoot" }));
    setVisible("hidden");
    vi.setSystemTime(t0 + 200 * 60_000);
    setVisible("visible");
    expect(useStage.getState().scene).toBe("shoot");
  });

  it("does not open the task over a running voice turn", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = new Date(`${DAY}T12:00:00Z`).getTime();
    vi.setSystemTime(t0);
    renderHook(() => usePocketLifecycle());
    act(() => useStage.getState().setScene("ration"));
    setVisible("hidden");
    vi.setSystemTime(t0 + RETURN_AFTER_MS + 60_000);
    act(() => useVoice.setState({ status: "speaking" }));
    setVisible("visible");
    expect(useStage.getState().scene).toBe("ration");
  });
});

describe("the stage store", () => {
  it("setScene('task') on a laptop opens today", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    useStage.getState().setScene("task");
    expect(useStage.getState().scene).toBe("today");
  });

  it("setScene('task') on a phone opens the task card", () => {
    useStage.setState({ scene: "today", pocketView: "rest" });
    useStage.getState().setScene("task");
    expect(useStage.getState()).toMatchObject({ scene: "task", pocketView: "card" });
  });
});
