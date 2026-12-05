import { act } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScriptCard, ScriptFull, TodayView } from "../../types/db";

const markShot = vi.fn((_id: number) => Promise.resolve());
const fetchScript = vi.fn((_id: number): Promise<ScriptFull | null> => Promise.resolve(null));
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  markShot: (id: number) => markShot(id),
  fetchScript: (id: number) => fetchScript(id),
}));

const { useContent } = await import("../content/store");
const { DEFAULT_STUDIO_SETTINGS, loadStudioSettings } = await import("./settings");
const { speakThreshold, useStudio } = await import("./store");

const script = (id: number, status: ScriptFull["status"] = "ready"): ScriptFull => ({
  id, title: `Сценарий ${id}`, status, duration_sec: 30,
  hook: "Я встаю в шесть — и вот что я делаю первым делом.",
  beats: [
    { label: "кадр 1", text: "Ставлю чайник и открываю шторы: свет — мой будильник." },
    { label: "кадр 2", text: "Пять минут на растяжку, пока малыш ещё спит." },
    { label: "кадр 3", text: "Кофе и план на день — три пункта, не больше." },
  ],
  cta: "Напиши в комментариях, во сколько встаёшь ты.",
});
const card = (id: number, status: ScriptCard["status"], topic_id: number | null): ScriptCard => ({ id, title: `Сценарий ${id}`, status, duration_sec: 30, topic_id });
const today = (topicScripts: ScriptCard[], extra: ScriptCard[] = []): TodayView => ({
  day: "2026-12-05",
  topics: topicScripts.map((s, i) => ({ id: i + 1, title: `Тема ${i + 1}`, why: "", color: "a" as const, source: "niche" as const, script: s })),
  extra, writing: 0, shot: 0, total: topicScripts.length + extra.length,
});

const S = () => useStudio.getState();

beforeEach(() => {
  localStorage.clear();
  markShot.mockClear();
  fetchScript.mockClear();
  act(() => {
    S().close();
    useStudio.setState({ settings: { ...DEFAULT_STUDIO_SETTINGS } });
    useContent.getState().reset();
  });
});

describe("studio store (laptop studio)", () => {
  it("opens on «Проверь кадр» with the camera on, straight on the prompter without it", () => {
    act(() => S().openFor(script(1), 0));
    expect([S().open, S().phase, S().take]).toEqual([true, "check", 1]);
    expect(S().w.words.length).toBe(43);
    act(() => S().close());
    act(() => S().setSetting("camera", false));
    act(() => S().openFor(script(1), 0));
    expect(S().phase).toBe("prompt");
  });

  it("settings are remembered on the device; a broken value gives the defaults", () => {
    act(() => S().setSetting("phoneSide", "left"));
    act(() => S().setSetting("zones", true));
    expect(loadStudioSettings()).toEqual({ ...DEFAULT_STUDIO_SETTINGS, phoneSide: "left", zones: true });
    localStorage.setItem("lefiria.studio", "{не json");
    expect(loadStudioSettings()).toEqual(DEFAULT_STUDIO_SETTINGS);
    localStorage.setItem("lefiria.studio", JSON.stringify({ phoneSide: "top", mult: 9, glow: "да" }));
    expect(loadStudioSettings()).toEqual({ ...DEFAULT_STUDIO_SETTINGS, mult: 1.5 });
  });

  it("a late position does not move the text back", () => {
    act(() => S().openFor(script(1), 0));
    act(() => S().startTake(0));
    const first = S().phraseMark();
    const second = S().phraseMark();
    act(() => S().applyPosition(16, second));
    expect(S().wordIndex()).toBe(16);
    act(() => S().applyPosition(5, first));
    expect(S().wordIndex()).toBe(16);
  });

  it("«снято» ends the take, marks the script shot; «заново» starts take 2 from the first word", () => {
    act(() => S().openFor(script(7), 0));
    act(() => S().startTake(1000));
    act(() => S().frame(1, 1, 2000));
    act(() => S().command("shot", 35_000));
    expect(S().phase).toBe("done");
    expect(S().result?.take).toBe(1);
    expect(S().result?.totalMs).toBe(34_000);
    expect(markShot).toHaveBeenCalledWith(7);
    act(() => S().againTake(40_000));
    expect([S().take, S().wordIndex(), S().phase, S().result]).toEqual([2, 0, "prompt", null]);
    act(() => S().command("shot", 50_000));
    expect(markShot).toHaveBeenCalledTimes(1); // already shot
    act(() => S().command("again", 60_000)); // works on «Дубль снят» too
    expect([S().take, S().phase]).toEqual([3, "prompt"]);
  });

  it("«стоп» pauses: the text stands; with the mic off the words go on by themselves", () => {
    act(() => S().setSetting("mic", false));
    act(() => S().openFor(script(1), 0));
    act(() => S().startTake(0));
    act(() => S().frame(1, 0, 1000));
    expect(S().wordIndex()).toBe(2);
    act(() => S().command("stop", 1000));
    expect(S().paused).toBe(true);
    act(() => S().frame(1, 0, 2000));
    expect(S().wordIndex()).toBe(2);
    act(() => S().command("next", 2000)); // on pause «дальше» only goes on
    expect([S().paused, S().wordIndex()]).toEqual([false, 2]);
  });

  it("with the mic on the text moves only on the voice over the threshold", () => {
    act(() => S().setSetting("camera", false));
    act(() => S().openFor(script(1), 0));
    act(() => S().frame(1, 0.05, 1000));
    expect(S().wordIndex()).toBe(0);
    act(() => S().frame(1, 0.5, 2000));
    expect(S().wordIndex()).toBe(2);
    expect(speakThreshold(null)).toBe(0.15);
    expect(speakThreshold(0.02)).toBe(0.12);
    expect(speakThreshold(0.1)).toBe(0.2);
  });

  it("all words read and 2 s of silence: «Дубль снят»; the time of each step is counted", () => {
    act(() => S().setSetting("camera", false));
    act(() => S().openFor(script(1), 0));
    for (let i = 0; i < 400 && S().phase === "prompt"; i++) act(() => S().frame(0.1, 1, i * 100));
    expect(S().wordIndex()).toBe(43);
    for (let i = 0; i < 30 && S().phase === "prompt"; i++) act(() => S().frame(0.1, 0, 40_000 + i * 100));
    expect(S().phase).toBe("done");
    expect(S().result?.stepMs.length).toBe(5);
    expect(S().result!.stepMs[0]).toBeGreaterThan(3000); // 11 words at 2.6 a second
    expect(S().result!.stepMs.every((ms) => ms > 0)).toBe(true);
  });

  it("«Следующий» opens the first script of the day not shot yet, take 1, without the frame check", async () => {
    act(() => useContent.getState().setToday(today([card(1, "shot", 1), card(2, "ready", 2)], [card(3, "ready", null)])));
    fetchScript.mockImplementation((id) => Promise.resolve(script(id)));
    act(() => S().openFor(script(1, "shot"), 0));
    act(() => S().startTake(0));
    act(() => S().command("shot", 1000));
    await act(() => S().nextScript());
    expect(fetchScript).toHaveBeenCalledWith(2);
    expect([S().script?.id, S().take, S().phase, S().wordIndex()]).toEqual([2, 1, "prompt", 0]);
  });

  it("when every script of the day is shot, «Следующий» opens nothing", async () => {
    act(() => useContent.getState().setToday(today([card(1, "shot", 1)], [card(3, "shot", null)])));
    act(() => S().openFor(script(1, "shot"), 0));
    act(() => S().startTake(0));
    act(() => S().command("shot", 1000));
    await act(() => S().nextScript());
    expect(fetchScript).not.toHaveBeenCalled();
    expect([S().script?.id, S().phase]).toEqual([1, "done"]);
  });

  it("close() resets everything but the settings", () => {
    act(() => S().setSetting("glow", true));
    act(() => S().openFor(script(1), 0));
    act(() => S().setNoise(0.04));
    act(() => S().close());
    expect([S().open, S().script, S().take, S().noise, S().settings.glow]).toEqual([false, null, 0, null, true]);
  });
});
