import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import type { TurnEvent, TurnInput } from "../../shared/lib/api";
import type { IdeaCard, TodayView } from "../../types/db";

// «Идея в копилку» (pocket Efi §6) with the real voice controller and session over a fake room: the microphone, the
// VAD and the speech player are fakes, voice-turn answers what the test says.
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => ({ status: "signed_in", userId: "u1" }) }));
vi.mock("../auth/useProfile", () => ({ useProfile: () => ({ data: { timezone: "UTC", assistant_name: "Эфи" } }) }));

const signOut = vi.fn(async () => {});
vi.mock("../../shared/lib/supabase", () => ({
  supabase: () => ({ auth: { getSession: async () => ({ data: { session: { access_token: "tok" } } }), signOut } }),
}));

let answer: TurnEvent[] = [];
const turns: TurnInput[] = [];
vi.mock("../../shared/lib/api", async (orig) => ({
  ...(await orig<typeof import("../../shared/lib/api")>()),
  warmUp: () => {},
  fetchTts: () => Promise.reject(new Error("no tts in tests")),
  voiceTurn: (input: TurnInput) => {
    turns.push(input);
    const events = answer;
    return (async function* () {
      for (const e of events) yield e;
    })();
  },
}));

vi.mock("../camera/camera", async (orig) => ({
  ...(await orig<typeof import("../camera/camera")>()),
  startCamera: async () => true,
  stopCamera: () => {},
  captureFrame: async () => new Blob(["frame"], { type: "image/jpeg" }),
}));

interface VadOpts { onSpeechStart(): void; onSpeechEnd(a: Float32Array): void; onVADMisfire(): void }
let vad: VadOpts | null = null;
vi.mock("@ricky0123/vad-web", () => ({
  MicVAD: {
    new: async (opts: VadOpts) => {
      vad = opts;
      return { start: async () => {}, pause: async () => {}, destroy: async () => {} };
    },
  },
}));

const said: unknown[] = [];
vi.mock("../voice/player", () => ({
  SpeechPlayer: class {
    speaking = false;
    analyser = {};
    enqueue(s: unknown) { said.push(s); }
    drain() { return Promise.resolve(); }
    stop() {}
  },
}));

const micTrack = { stop: vi.fn() };
vi.mock("../voice/audio", async (orig) => ({
  ...(await orig<typeof import("../voice/audio")>()),
  openMic: async () => ({ getTracks: () => [micTrack] }) as unknown as MediaStream,
}));

let serverIdeas: IdeaCard[] = [];
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  refreshContent: vi.fn(async (what: string[]) => {
    const { useContent } = await import("../content/store");
    if (what.includes("ideas")) useContent.getState().setIdeas(serverIdeas);
  }),
  touchSeen: vi.fn(async () => {}),
}));
vi.mock("../ration/store", async (orig) => ({
  ...(await orig<typeof import("../ration/store")>()),
  fetchMealTimes: vi.fn(async () => []),
}));

vi.stubGlobal("AudioContext", class {
  resume() { return Promise.resolve(); }
  close() { return Promise.resolve(); }
  createAnalyser() { return { fftSize: 0 }; }
  createMediaStreamSource() { return { connect() {} }; }
});

const { useContent } = await import("../content/store");
const { useChat } = await import("../conversation/store");
const { useStage } = await import("../stage/store");
const { EMPTY_POCKET, usePocket } = await import("./store");
const { TaskScene } = await import("./TaskScene");
const { cancelIdea, session, setWalkie, useVoice } = await import("../voice/controller");
const { ECHO_TAIL_MS } = await import("../voice/session");

const NOW = new Date("2026-12-05T12:00:00Z");
const today: TodayView = { day: "2026-12-05", topics: [], extra: [], writing: 0, shot: 0, total: 0, stories: [], topicsAt: null };
const idea = (id: number, text: string, created_at: string, used_topic_id: number | null = null): IdeaCard => ({ id, text, created_at, used_topic_id });
const OLD: IdeaCard[] = [
  idea(6, "Что в моей сумке на прогулку", "2026-12-04T09:00:00Z"),
  idea(5, "Три завтрака одной рукой", "2026-12-03T09:00:00Z", 41),
  idea(4, "Дневной сон по часам", "2026-12-01T09:00:00Z"),
  idea(3, "Мои покупки на неделю", "2026-11-30T09:00:00Z"),
  idea(2, "Как я сушу волосы за две минуты", "2026-11-29T09:00:00Z"),
  idea(1, "Прогулка с коляской по снегу", "2026-11-28T09:00:00Z"),
];
const NEW = idea(7, "Сравнить прикорм из магазина и домашний", "2026-12-05T11:59:50Z");

const settle = () => act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); });
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const btn = (name: string) => screen.getByRole("button", { name });
const tap = async (name: string) => {
  await act(async () => void fireEvent.click(btn(name)));
  await settle();
};
const done = { type: "done", data: { message_id: null, voice_seconds_left: 300 } } as TurnEvent;
const ideaEv = (i: IdeaCard, duplicate = false) => ({ type: "idea", data: { id: i.id, text: i.text, duplicate } }) as TurnEvent;
const errorEv = (code: string) => ({ type: "error", data: { code } }) as TurnEvent;

/** A phrase heard by the VAD while listening. */
async function speak() {
  await act(async () => vad!.onSpeechEnd(new Float32Array(16000)));
  await settle();
}

async function open() {
  render(<TaskScene />);
  await settle();
  await tap("Начать");
  await settle();
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  await session.stop();
  await setWalkie(false);
  answer = [];
  turns.length = 0;
  said.length = 0;
  vad = null;
  serverIdeas = OLD;
  localStorage.clear();
  usePocket.setState({ ...EMPTY_POCKET });
  useChat.setState({ bubbles: [] });
  useContent.getState().reset();
  useContent.setState({ today, ideas: OLD, locations: [{ id: 1, name: "Кухня", note: null, photo_url: null }] });
  useStage.setState({ scene: "task", pocketView: "card", pause: null, toast: null });
});
afterEach(async () => {
  cleanup();
  cancelIdea();
  await settle();
  vi.useRealTimers();
});

describe("«Идея в копилку» (pocket Efi §6)", () => {
  it("«Начать»: the accent circle and «Идея в копилку»; the session listens at once, Efi asks nothing", async () => {
    await open();
    const view = screen.getByTestId("idea-view");
    expect(within(view).getByTestId("idea-orb")).toBeTruthy();
    expect(within(view).getByText("Идея в копилку")).toBeTruthy();
    expect(within(view).getByText("Скажи как есть. Закончишь — просто замолчи.")).toBeTruthy();
    expect(useVoice.getState().status).toBe("listening");
    expect(turns).toHaveLength(0);
    expect(said).toHaveLength(0);
  });

  it("the phrase goes as an idea: «Записала», the box with the new idea lit, nothing said, the microphone closes", async () => {
    await open();
    answer = [ideaEv(NEW), done];
    serverIdeas = [NEW, ...OLD];
    await speak();

    expect(turns).toHaveLength(1);
    expect(turns[0]!.idea).toBe(true);
    expect(turns[0]!.audio).toBeInstanceOf(Blob);
    expect(turns[0]!.frame ?? null).toBeNull();
    expect(screen.getByText("Копилка · 7 идей")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Записала. Ночью посмотрю копилку, когда буду писать темы." })).toBeTruthy();
    const rows = screen.getAllByTestId("idea-row");
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain(NEW.text);
    expect(rows[0]!.textContent).toContain("только что");
    expect(rows[0]!.getAttribute("data-new")).toBe("true");
    expect(rows[1]!.getAttribute("data-new")).toBe("false");
    expect(rows[1]!.textContent).toContain("вчера");
    expect(rows[2]!.textContent).toContain("2 дня назад · стала темой");
    expect(btn("Ещё идея")).toBeTruthy();
    expect(btn("Готово")).toBeTruthy();
    expect(said).toHaveLength(0);
    expect(useChat.getState().bubbles).toHaveLength(0);
    expect(useVoice.getState().status).toBe("paused");
  });

  it("the new idea shows even before the box is read again", async () => {
    await open();
    answer = [ideaEv(NEW), done];
    serverIdeas = OLD; // the reread failed or is late
    await speak();
    expect(screen.getByText("Копилка · 7 идей")).toBeTruthy();
    expect(screen.getAllByTestId("idea-row")[0]!.textContent).toContain(NEW.text);
  });

  it("a duplicate: the same screen and «Такая идея уже есть в копилке»", async () => {
    await open();
    answer = [ideaEv(OLD[0]!, true), done];
    await speak();
    expect(screen.getByRole("heading", { name: "Записала. Ночью посмотрю копилку, когда буду писать темы." })).toBeTruthy();
    expect(screen.getByText("Такая идея уже есть в копилке")).toBeTruthy();
    expect(screen.getByText("Копилка · 6 идей")).toBeTruthy();
    expect(screen.getAllByTestId("idea-row")[0]!.textContent).toContain(OLD[0]!.text);
  });

  it("too short to hear: «Не расслышала, скажи ещё раз», and the session listens again for the idea", async () => {
    await open();
    answer = [errorEv("empty")];
    await speak();
    expect(screen.getByText("Не расслышала, скажи ещё раз")).toBeTruthy();
    expect(useChat.getState().bubbles).toHaveLength(0);
    await later(ECHO_TAIL_MS + 10);
    expect(useVoice.getState().status).toBe("listening");

    answer = [ideaEv(NEW), done];
    serverIdeas = [NEW, ...OLD];
    await speak();
    expect(turns).toHaveLength(2);
    expect(turns[1]!.idea).toBe(true);
    expect(screen.getByText("Копилка · 7 идей")).toBeTruthy();
  });

  it("a full box: «В копилке уже 100 идей — удали старые», the microphone closes", async () => {
    await open();
    answer = [errorEv("ideas_full")];
    await speak();
    expect(screen.getByText("В копилке уже 100 идей — удали старые")).toBeTruthy();
    expect(useChat.getState().bubbles).toHaveLength(0);
    expect(useVoice.getState().status).toBe("paused");
  });

  it("«Написать»: a field; sending makes the same idea turn with the typed text and no microphone", async () => {
    await open();
    await tap("Написать");
    expect(useVoice.getState().status).toBe("paused");
    const field = screen.getByRole("textbox", { name: "Идея" });
    answer = [ideaEv(NEW), done];
    serverIdeas = [NEW, ...OLD];
    await act(async () => void fireEvent.change(field, { target: { value: NEW.text } }));
    await tap("Записать");
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ text: NEW.text, idea: true });
    expect(turns[0]!.audio).toBeUndefined();
    expect(useChat.getState().bubbles).toHaveLength(0);
    expect(screen.getByText("Копилка · 7 идей")).toBeTruthy();
  });

  it("«Ещё идея» listens again; «Готово» is «Дело сделано»", async () => {
    await open();
    answer = [ideaEv(NEW), done];
    serverIdeas = [NEW, ...OLD];
    await speak();
    await tap("Ещё идея");
    expect(screen.getByTestId("idea-orb")).toBeTruthy();
    expect(useVoice.getState().status).toBe("listening");

    answer = [ideaEv(idea(8, "Ещё одна мысль", "2026-12-05T12:00:00Z")), done];
    await speak();
    await tap("Готово");
    expect(useStage.getState().pocketView).toBe("done");
    expect(screen.getByText("Дело сделано")).toBeTruthy();
    expect(usePocket.getState().done).toContain("idea");
  });

  it("✕ while listening: back to the task card, the microphone closes and the next phrase is a normal turn", async () => {
    await open();
    await tap("Выйти");
    await settle();
    expect(useStage.getState().pocketView).toBe("card");
    expect(useVoice.getState().status).toBe("paused");
    await act(async () => void session.start());
    await settle();
    answer = [done];
    await speak();
    expect(turns.at(-1)!.idea).toBeFalsy();
  });
});
