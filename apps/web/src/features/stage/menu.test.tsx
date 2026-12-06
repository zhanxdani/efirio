// The phone's menu (pocket Efi §16, variant Б): the «Меню» button with a dot, the scene rows with what is inside, a
// phrase and a live value, quick settings and the settings page inside the same sheet.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import type { Profile, RationView, TodayView } from "../../types/db";

vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({ status: "signed_in", userId: "u1", signOut: vi.fn(async () => {}) }),
}));

const PROFILE = {
  id: "u1", display_name: "Айгерим", first_name: null, assistant_name: "Эфи", accent: "fuchsia", tone: "friendly",
  timezone: "UTC", voice_key: "v2", walkie_mode: false, niche: null, blog_tone: null, ig_username: null, digest_time: "09:00:00",
} as Profile;
const db = { profile: { ...PROFILE }, updates: [] as Record<string, unknown>[], failUpdate: false };
function from(_table: string) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: async () => ({ data: [], error: null }),
    single: async () => ({ data: { ...db.profile }, error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
    update: (patch: Record<string, unknown>) => ({
      eq: async () => {
        db.updates.push(patch);
        if (db.failUpdate) return { error: { message: "boom" } };
        db.profile = { ...db.profile, ...patch } as Profile;
        return { error: null };
      },
    }),
  };
  return chain;
}
vi.mock("../../shared/lib/supabase", () => ({
  supabase: () => ({ from, auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) } }),
}));

const appAction = vi.fn<(action: string, payload: Record<string, unknown>, token: string) => Promise<unknown>>();
vi.mock("../../shared/lib/api", async (orig) => ({
  ...(await orig<typeof import("../../shared/lib/api")>()),
  appAction: (a: string, p: Record<string, unknown>, t: string) => appAction(a, p, t),
}));

const refreshContent = vi.fn(async (_k?: string[]) => {});
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  refreshContent: (k?: string[]) => refreshContent(k),
}));
vi.mock("../research/store", async (orig) => ({
  ...(await orig<typeof import("../research/store")>()),
  refreshResearch: vi.fn(async () => {}),
}));

const { useContent } = await import("../content/store");
const { useRation } = await import("../ration/store");
const { useResearch } = await import("../research/store");
const { EMPTY_POCKET, usePocket } = await import("../pocket/store");
const { useStage } = await import("./store");
const { MenuSheet } = await import("./MenuSheet");
const { StageHeader } = await import("./StageHeader");
const { MENU_SCENES, menuDot } = await import("./MenuList");

const TOPICS_AT = "2026-12-06T03:00:00Z";
const topic = (id: number) => ({ id, title: `Тема ${id}`, status: "new" });
const today = (over: Partial<TodayView> = {}): TodayView =>
  ({ day: "2026-12-06", topics: [topic(1), topic(2), topic(3)], extra: [], writing: 0, shot: 0, total: 2, stories: [], topicsAt: TOPICS_AT, ...over }) as TodayView;
const ration = (over: Partial<RationView> = {}): RationView => ({
  day: "2026-12-06", coaching: true, complete: true, daily_kcal: 1900, eaten: 1260, remaining: 640, entries: [], goal: null,
  weight: { last: null, last_day: null, series: [] }, ...over,
});

// react-query hands its results over in a macrotask
const settle = () => act(async () => {
  for (let i = 0; i < 4; i++) {
    await new Promise((r) => setTimeout(r, 0));
    for (let j = 0; j < 10; j++) await Promise.resolve();
  }
});
function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}
async function openMenu() {
  wrap(<><StageHeader name="Айгерим" onSky /><MenuSheet /></>);
  await settle();
  await click(screen.getByRole("button", { name: "Меню" }));
}
const click = async (el: HTMLElement) => {
  await act(async () => void fireEvent.click(el));
  await settle();
};
const sheet = () => screen.getByRole("dialog");
const sceneRow = (scene: string) => within(sheet()).getByTestId(`menu-scene-${scene}`);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T10:00:00Z"));
  vi.unstubAllGlobals();
  db.profile = { ...PROFILE };
  db.updates = [];
  db.failUpdate = false;
  appAction.mockReset();
  appAction.mockImplementation(async (action: string) => {
    if (action === "voices") return { voices: [{ key: "v1", label: "Talia" }, { key: "v2", label: "Jade" }, { key: "v3", label: "Elara" }] };
    throw new Error(`unexpected ${action}`);
  });
  refreshContent.mockClear();
  localStorage.clear();
  usePocket.setState({ ...EMPTY_POCKET });
  useContent.getState().reset();
  useContent.setState({
    today: today(),
    scripts: { ready: 2 } as unknown as ReturnType<typeof useContent.getState>["scripts"],
    locations: [{ id: 1, name: "Кухня", note: null, photo_url: null }, { id: 2, name: "Балкон", note: null, photo_url: null }],
  });
  useRation.getState().reset();
  useRation.getState().set(ration());
  useResearch.setState({ view: { count: 58, competitors: [] } as unknown as ReturnType<typeof useResearch.getState>["view"] });
  useStage.setState({ scene: "today", menuOpen: false, menuPage: "menu", settingsRow: null, inFrame: false, toast: null, pocketView: "card" });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the scene rows", () => {
  it("follow MENU_SCENES with a title, what is inside and a phrase; no «Настройки» among them", async () => {
    expect(MENU_SCENES).toEqual(["task", "today", "scripts", "ration", "research", "locations"]);
    await openMenu();
    const rows = within(sheet()).getAllByTestId(/^menu-scene-/);
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual(MENU_SCENES.map((s) => `menu-scene-${s}`));
    const text = (s: string) => {
      const r = sceneRow(s);
      return [r.querySelector("[data-menu-title]")!.textContent, r.querySelector("[data-menu-about]")!.textContent, r.querySelector("[data-menu-say]")!.textContent];
    };
    expect(text("task")).toEqual(["Дело на 10 минут", "Одно дело, пока малыш спит", "«дай дело»"]);
    expect(text("today")).toEqual(["Сегодня", "Темы, сценарии и сторис дня", "«что на сегодня?»"]);
    expect(text("scripts")).toEqual(["Сценарии и идеи", "Все сценарии и копилка идей", "«запомни идею…»"]);
    expect(text("ration")).toEqual(["Рацион", "Еда, норма и вес", "«запиши обед»"]);
    expect(text("research")).toEqual(["Конкуренты", "Что залетает у других", "«что у конкурентов?»"]);
    expect(text("locations")).toEqual(["Места", "Где снимать, свет и фон", "«подбери место»"]);
    expect(within(sheet()).queryByTestId("menu-scene-settings")).toBeNull();
    expect(within(sheet()).getByText("Нажми раздел или скажи — фразы под названием.")).toBeTruthy();
  });

  it("with coaching off the ration row says «Еда и вес» and no norm", async () => {
    useRation.getState().set(ration({ coaching: false, daily_kcal: null, remaining: null }));
    await openMenu();
    expect(sceneRow("ration").querySelector("[data-menu-about]")!.textContent).toBe("Еда и вес");
    expect(within(sceneRow("ration")).getByTestId("menu-value-ration").textContent).toBe("учёт");
  });

  it("live values on the right; no places, nothing", async () => {
    await openMenu();
    const value = (s: string) => within(sheet()).queryByTestId(`menu-value-${s}`)?.textContent ?? null;
    expect(value("task")).toBeNull();
    expect(value("today")).toBe("3 темы");
    expect(value("scripts")).toBe("2 готовы");
    expect(value("ration")).toBe("осталось 640 ккал");
    expect(value("research")).toBe("58 роликов");
    expect(value("locations")).toBe("2 места");
    cleanup();
    useContent.setState({ locations: [] });
    await openMenu();
    expect(within(sheet()).queryByTestId("menu-value-locations")).toBeNull();
  });

  it("the current scene is lit; a tap opens the scene and closes the menu; the open today is read again", async () => {
    await openMenu();
    expect(sceneRow("today").getAttribute("aria-current")).toBe("page");
    expect(sceneRow("ration").getAttribute("aria-current")).toBeNull();
    await click(sceneRow("today"));
    expect(refreshContent).toHaveBeenCalledWith(["today"]);
    expect(useStage.getState().menuOpen).toBe(false);

    await click(screen.getByRole("button", { name: "Меню" }));
    await click(sceneRow("locations"));
    expect(useStage.getState().scene).toBe("locations");
    expect(useStage.getState().menuOpen).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("quick settings", () => {
  it("«В кадре» and «Рация» switch; «Рация» that did not save goes back with the toast", async () => {
    await openMenu();
    expect(within(sheet()).getByText("Быстрые настройки")).toBeTruthy();
    await click(within(sheet()).getByRole("switch", { name: /В кадре/ }));
    expect(useStage.getState().inFrame).toBe(true);

    await click(within(sheet()).getByRole("switch", { name: /Рация/ }));
    expect(db.updates).toEqual([{ walkie_mode: true }]);
    expect((within(sheet()).getByRole("switch", { name: /Рация/ }) as HTMLInputElement).checked).toBe(true);

    db.failUpdate = true;
    await click(within(sheet()).getByRole("switch", { name: /Рация/ }));
    expect((within(sheet()).getByRole("switch", { name: /Рация/ }) as HTMLInputElement).checked).toBe(true);
    expect(useStage.getState().toast).toBe("Не сохранилось, попробуй ещё раз");
  });

  it("«Голос Эфи · Jade ›» opens the settings page with the voice open", async () => {
    await openMenu();
    const voice = within(sheet()).getByRole("button", { name: /Голос Эфи/ });
    expect(voice.textContent).toContain("Jade");
    await click(voice);
    expect(within(sheet()).getByRole("heading", { name: "Настройки" })).toBeTruthy();
    expect(within(sheet()).getByRole("radiogroup", { name: "Голос" })).toBeTruthy();
  });

  it("«Все настройки» opens the page in the sheet; «‹» goes back to the menu, ✕ closes", async () => {
    await openMenu();
    await click(within(sheet()).getByRole("button", { name: /Все настройки/ }));
    expect(within(sheet()).getByRole("heading", { name: "Настройки" })).toBeTruthy();
    expect(within(sheet()).getByRole("heading", { name: "Эфи" })).toBeTruthy();
    expect(sheet().querySelector(".on-light")).toBeTruthy();
    await click(within(sheet()).getByRole("button", { name: "Назад к меню" }));
    expect(within(sheet()).getByRole("heading", { name: "Меню" })).toBeTruthy();
    expect(within(sheet()).getAllByTestId(/^menu-scene-/)).toHaveLength(6);
    await click(within(sheet()).getByRole("button", { name: /Все настройки/ }));
    await click(within(sheet()).getByRole("button", { name: "Закрыть" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(useStage.getState().scene).toBe("today");
  });
});

describe("«открой настройки»", () => {
  it("on a phone setScene(settings) opens the sheet on the settings page and keeps the scene", async () => {
    wrap(<MenuSheet />);
    await act(async () => useStage.getState().setScene("settings"));
    await settle();
    expect(useStage.getState().scene).toBe("today");
    expect(useStage.getState().menuOpen).toBe(true);
    expect(within(sheet()).getByRole("heading", { name: "Настройки" })).toBeTruthy();
  });

  it("on a laptop the settings scene opens on the row asked for", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    const { SettingsScene } = await import("./scenes/SettingsScene");
    useStage.getState().openSettings("competitors");
    expect(useStage.getState().scene).toBe("settings");
    wrap(<SettingsScene />);
    await settle();
    expect(screen.getByTestId("competitors")).toBeTruthy();
  });

  it("on a laptop it is the settings scene", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
    useStage.getState().setScene("settings");
    expect(useStage.getState().scene).toBe("settings");
    expect(useStage.getState().menuOpen).toBe(false);
  });
});

describe("the menu dot", () => {
  it("menuDot: never opened → dot; opened → none; topics came after the opening → dot", () => {
    const at = Date.parse(TOPICS_AT);
    expect(menuDot({ openedAt: null, topicsAt: null })).toBe(true);
    expect(menuDot({ openedAt: at + 1000, topicsAt: at })).toBe(false);
    expect(menuDot({ openedAt: at - 1000, topicsAt: at })).toBe(true);
    expect(menuDot({ openedAt: at, topicsAt: null })).toBe(false);
  });

  it("the button shows the dot until the menu is opened, and no numbers", async () => {
    wrap(<><StageHeader name="Айгерим" onSky /><MenuSheet /></>);
    await settle();
    const button = screen.getByRole("button", { name: "Меню" });
    expect(within(button).getByTestId("menu-dot")).toBeTruthy();
    expect(button.textContent).not.toMatch(/\d/);
    await click(button);
    expect(usePocket.getState().menuOpenedAt).not.toBeNull();
    expect(within(screen.getByRole("button", { name: "Меню" })).queryByTestId("menu-dot")).toBeNull();
  });
});
