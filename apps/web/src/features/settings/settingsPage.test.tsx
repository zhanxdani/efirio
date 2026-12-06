// One settings page for the phone (in the menu sheet) and the laptop (the settings scene): groups and rows of the
// design's §16 table, arrow rows that open in place one at a time, the assistant's name, how Efi calls the blogger,
// the voice with «послушать», the character (F-8) and the switches that already were there.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import type { Profile, RationView } from "../../types/db";

vi.mock("../auth/AuthProvider", () => ({
  useAuth: () => ({ status: "signed_in", userId: "u1", signOut: vi.fn(async () => {}) }),
}));

const PROFILE: Profile = {
  id: "u1",
  display_name: "Айгерим",
  first_name: "Aigerim",
  assistant_name: "Эфи",
  accent: "fuchsia",
  tone: "friendly",
  timezone: "Asia/Bishkek",
  voice_key: "v2",
  walkie_mode: false,
  niche: "мама в декрете",
  blog_tone: "тёплый, с юмором",
  ig_username: "aigerim.mom",
  digest_time: "09:00:00",
} as Profile;

interface Gate {
  promise: Promise<void>;
  open(): void;
}
function gate(): Gate {
  let open = () => {};
  const promise = new Promise<void>((r) => { open = r; });
  return { promise, open };
}

const db = {
  profile: { ...PROFILE } as Profile,
  updates: [] as Record<string, unknown>[],
  failUpdate: false,
  hold: null as Gate | null,
  facts: [{ id: 1, text: "дочке два года" }, { id: 2, text: "снимаю на кухне" }, { id: 3, text: "не ем сахар" }, { id: 4, text: "муж Азамат" }],
  days: [{ id: 7, day: "2026-12-04", text: "Говорили про сторис" }, { id: 8, day: "2026-12-03", text: "Писали сценарий" }],
};

function from(table: string) {
  const rows = table === "memory_facts" ? db.facts : table === "day_summaries" ? db.days : [];
  const chain = {
    select: () => chain,
    eq: () => chain,
    order: async () => ({ data: [...rows], error: null }),
    single: async () => ({ data: { ...db.profile }, error: null }),
    maybeSingle: async () => ({ data: null, error: null }),
    update: (patch: Record<string, unknown>) => ({
      eq: async () => {
        db.updates.push(patch);
        if (db.hold) await db.hold.promise;
        if (db.failUpdate) return { error: { message: "check violation" } };
        db.profile = { ...db.profile, ...patch } as Profile;
        return { error: null };
      },
    }),
    delete: () => ({ eq: async () => ({ error: null }) }),
  };
  return chain;
}
vi.mock("../../shared/lib/supabase", () => ({
  supabase: () => ({ from, auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }) } }),
}));

const VOICES = [{ key: "v1", label: "Talia" }, { key: "v2", label: "Jade" }, { key: "v3", label: "Elara" }];
const appAction = vi.fn<(action: string, payload: Record<string, unknown>, token: string) => Promise<unknown>>();
const fetchTts = vi.fn(async (_id: string, _token: string) => new ArrayBuffer(8));
vi.mock("../../shared/lib/api", async (orig) => ({
  ...(await orig<typeof import("../../shared/lib/api")>()),
  appAction: (a: string, p: Record<string, unknown>, t: string) => appAction(a, p, t),
  fetchTts: (id: string, t: string) => fetchTts(id, t),
}));

const played: string[] = [];
class FakeAudioContext {
  destination = {};
  state = "running";
  async resume() {}
  async close() { this.state = "closed"; }
  async decodeAudioData(_b: ArrayBuffer) { return { duration: 2 }; }
  createBufferSource() {
    return { buffer: null as unknown, onended: null as null | (() => void), connect: () => {}, start: () => played.push("start") };
  }
}

const { ApiError } = await import("../../shared/lib/api");
const { useRation } = await import("../ration/store");
const { useResearch } = await import("../research/store");
const { useStage } = await import("../stage/store");
const { SettingsPage } = await import("./SettingsPage");
const { SettingsScene } = await import("../stage/scenes/SettingsScene");
const { NAME_MAX } = await import("../auth/useProfile");

const ration = (over: Partial<RationView> = {}): RationView => ({
  day: "2026-12-05", coaching: true, complete: true, daily_kcal: 1900, eaten: 740, remaining: 1160, entries: [], goal: null,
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
async function open(ui: ReactNode = <SettingsPage />) {
  wrap(ui);
  await settle();
  await settle();
}
const row = (name: RegExp) => screen.getByRole("button", { name });
const click = async (el: HTMLElement) => {
  await act(async () => void fireEvent.click(el));
  await settle();
};

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.stubGlobal("AudioContext", FakeAudioContext);
  db.profile = { ...PROFILE };
  db.updates = [];
  db.failUpdate = false;
  db.hold = null;
  played.length = 0;
  appAction.mockReset();
  appAction.mockImplementation(async (action: string, payload: Record<string, unknown>) => {
    if (action === "voices") return { voices: VOICES };
    if (action === "voice_preview") return { tts_id: `tts-${String(payload.voice_key)}` };
    if (action === "nutrition_save") return { ration: ration({ coaching: payload.coaching !== false }), norm: null, minor: false };
    throw new Error(`unexpected ${action}`);
  });
  fetchTts.mockClear();
  useRation.getState().reset();
  useRation.getState().set(ration());
  useResearch.setState({
    view: {
      competitors: [
        { username: "mom.one", status: "active" },
        { username: "mom.two", status: "active" },
        { username: "mom.three", status: "private" },
      ],
    } as unknown as ReturnType<typeof useResearch.getState>["view"],
  });
  useStage.setState({ scene: "settings", inFrame: false, toast: null });
});
afterEach(() => {
  cleanup();
});

describe("the settings page (pocket Efi §16)", () => {
  it("groups and rows follow the §16 table; the values stand on the right", async () => {
    await open();
    const groups = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(groups).toEqual(["Эфи", "Блог", "Рацион", "Вид", "Память", "Аккаунт"]);
    const titles = Array.from(document.querySelectorAll("[data-row-title]")).map((e) => e.textContent);
    expect(titles).toEqual([
      "Как зовут помощника", "Как Эфи зовёт тебя", "Голос", "Характер", "Рация",
      "Ниша и тон", "Мой Instagram", "Утренние темы в Telegram", "Конкуренты",
      "Советы по рациону", "Рост, вес, цель",
      "В кадре", "Цвет",
      "Что Эфи помнит", "О чём говорили",
      "Политика конфиденциальности", "Выйти", "Удалить аккаунт",
    ]);
    const value = (title: string) => {
      const r = Array.from(document.querySelectorAll("[data-row-title]")).find((e) => e.textContent === title)!.closest("[data-row]")!;
      return r.querySelector("[data-row-value]")?.textContent ?? "";
    };
    expect(value("Как зовут помощника")).toBe("Эфи");
    expect(value("Как Эфи зовёт тебя")).toBe("Айгерим");
    expect(value("Голос")).toBe("Jade");
    expect(value("Характер")).toBe("спокойный продюсер");
    expect(value("Ниша и тон")).toBe("мама в декрете · тёплый, с юмором");
    expect(value("Мой Instagram")).toBe("@aigerim.mom");
    expect(value("Утренние темы в Telegram")).toBe("09:00");
    expect(value("Конкуренты")).toBe("3");
    expect(value("Что Эфи помнит")).toBe("4");
    expect(value("О чём говорили")).toBe("2 дня");
    expect(screen.getByRole("link", { name: /Политика конфиденциальности/ }).getAttribute("href")).toMatch(/^https:\/\//);
  });

  it("an arrow row opens in place; opening another closes it", async () => {
    await open();
    await click(row(/Как зовут помощника/));
    expect(row(/Как зовут помощника/).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("textbox", { name: "Как зовут помощника" })).toBeTruthy();
    await click(row(/Конкуренты/));
    expect(row(/Как зовут помощника/).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("textbox", { name: "Как зовут помощника" })).toBeNull();
    expect(screen.getByTestId("competitors")).toBeTruthy();
    await click(row(/Конкуренты/));
    expect(screen.queryByTestId("competitors")).toBeNull();
  });

  it("open names a row to show opened", async () => {
    await open(<SettingsPage open="voice" />);
    expect(row(/^Голос/).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("radiogroup", { name: "Голос" })).toBeTruthy();
  });

  it("the assistant's name: empty or longer than 40 is a field error and nothing is saved; «Ая» is saved", async () => {
    expect(NAME_MAX).toBe(40);
    await open(<SettingsPage open="assistant" />);
    const field = () => screen.getByRole("textbox", { name: "Как зовут помощника" }) as HTMLInputElement;
    const save = () => screen.getByRole("button", { name: "Сохранить имя" });
    expect(field().value).toBe("Эфи");

    await act(async () => void fireEvent.change(field(), { target: { value: "   " } }));
    await click(save());
    expect(screen.getByText("От 1 до 40 символов")).toBeTruthy();
    await act(async () => void fireEvent.change(field(), { target: { value: "а".repeat(41) } }));
    await click(save());
    expect(screen.getByText("От 1 до 40 символов")).toBeTruthy();
    expect(db.updates).toEqual([]);

    await act(async () => void fireEvent.change(field(), { target: { value: " Ая " } }));
    await click(save());
    expect(db.updates).toEqual([{ assistant_name: "Ая" }]);
    expect(screen.queryByText("От 1 до 40 символов")).toBeNull();
    expect(row(/Как зовут помощника/).querySelector("[data-row-value]")!.textContent).toBe("Ая");
  });

  it("how Efi calls the blogger is saved as display_name", async () => {
    await open(<SettingsPage open="name" />);
    const field = screen.getByRole("textbox", { name: "Как Эфи зовёт тебя" }) as HTMLInputElement;
    expect(field.value).toBe("Айгерим");
    await act(async () => void fireEvent.change(field, { target: { value: "Гера" } }));
    await click(screen.getByRole("button", { name: "Сохранить имя" }));
    expect(db.updates).toEqual([{ display_name: "Гера" }]);
  });

  it("a server error rolls the name back with «Не сохранилось, попробуй ещё раз»", async () => {
    db.failUpdate = true;
    db.hold = gate();
    await open(<SettingsPage open="assistant" />);
    await act(async () => void fireEvent.change(screen.getByRole("textbox", { name: "Как зовут помощника" }), { target: { value: "Ая" } }));
    await click(screen.getByRole("button", { name: "Сохранить имя" }));
    expect(row(/Как зовут помощника/).querySelector("[data-row-value]")!.textContent).toBe("Ая"); // at once
    await act(async () => db.hold!.open());
    await settle();
    expect(row(/Как зовут помощника/).querySelector("[data-row-value]")!.textContent).toBe("Эфи");
    expect(useStage.getState().toast).toBe("Не сохранилось, попробуй ещё раз");
  });

  it("the character: three options by F-8; «с юмором» saves tone sarcastic", async () => {
    await open(<SettingsPage open="tone" />);
    const group = screen.getByRole("radiogroup", { name: "Характер" });
    const options = within(group).getAllByRole("radio");
    expect(options.map((o) => o.closest("label")!.textContent)).toEqual(["строгая подруга", "спокойный продюсер", "с юмором"]);
    expect((within(group).getByRole("radio", { name: "спокойный продюсер" }) as HTMLInputElement).checked).toBe(true);
    await click(within(group).getByRole("radio", { name: "с юмором" }));
    expect(db.updates).toEqual([{ tone: "sarcastic" }]);
    expect(row(/Характер/).querySelector("[data-row-value]")!.textContent).toBe("с юмором");
  });

  it("the voice: «послушать» asks voice_preview and plays it apart from the voice session; picking saves voice_key", async () => {
    await open(<SettingsPage open="voice" />);
    const group = screen.getByRole("radiogroup", { name: "Голос" });
    expect(within(group).getAllByRole("radio").map((o) => o.closest("label")!.textContent)).toEqual(["Talia", "Jade", "Elara"]);
    await click(screen.getByRole("button", { name: "Послушать Elara" }));
    expect(appAction).toHaveBeenCalledWith("voice_preview", { voice_key: "v3" }, "tok");
    expect(fetchTts).toHaveBeenCalledWith("tts-v3", "tok");
    expect(played).toEqual(["start"]);
    expect(db.updates).toEqual([]); // listening is not picking

    await click(within(group).getByRole("radio", { name: "Elara" }));
    expect(db.updates).toEqual([{ voice_key: "v3" }]);
    expect(row(/^Голос/).querySelector("[data-row-value]")!.textContent).toBe("Elara");
  });

  it("too many previews: «Слишком часто — попробуй через пару минут»", async () => {
    appAction.mockImplementation(async (action: string) => {
      if (action === "voices") return { voices: VOICES };
      throw new ApiError("rate_limited", "too many", 429);
    });
    await open(<SettingsPage open="voice" />);
    await click(screen.getByRole("button", { name: "Послушать Talia" }));
    expect(useStage.getState().toast).toBe("Слишком часто — попробуй через пару минут");
    expect(played).toEqual([]);
  });

  it("the switches work as before: «Рация», «Советы по рациону», «В кадре»", async () => {
    await open();
    await click(screen.getByRole("switch", { name: /Рация/ }));
    expect(db.updates).toEqual([{ walkie_mode: true }]);
    expect((screen.getByRole("switch", { name: /Рация/ }) as HTMLInputElement).checked).toBe(true);

    const coaching = screen.getByTestId("coaching-switch") as HTMLInputElement;
    expect(coaching.checked).toBe(true);
    await click(coaching);
    expect(appAction).toHaveBeenCalledWith("nutrition_save", { coaching: false }, "tok");
    expect((screen.getByTestId("coaching-switch") as HTMLInputElement).checked).toBe(false);

    await click(screen.getByRole("switch", { name: /В кадре/ }));
    expect(useStage.getState().inFrame).toBe(true);
  });

  it("a switch that did not save goes back with the toast", async () => {
    db.failUpdate = true;
    await open();
    await click(screen.getByRole("switch", { name: /Рация/ }));
    expect((screen.getByRole("switch", { name: /Рация/ }) as HTMLInputElement).checked).toBe(false);
    expect(useStage.getState().toast).toBe("Не сохранилось, попробуй ещё раз");
  });

  it("the laptop's settings scene shows the same page", async () => {
    await open(<SettingsScene />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Эфи", "Блог", "Рацион", "Вид", "Память", "Аккаунт"]);
    expect(screen.getByTestId("coaching-switch")).toBeTruthy();
  });
});
