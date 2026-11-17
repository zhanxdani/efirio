import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import "../../i18n";
import { readContentScene } from "../../types/db";
import type { ScriptFull, TodayView } from "../../types/db";
import { waveState } from "../stage/Stage";
import { ScriptsScene, ShootScene, TodayScene, TopicMark } from "./ContentScenes";
import { stepsOf, useContent } from "./store";

const script: ScriptFull = {
  id: 7, title: "Моё утро", hook: "Вот что я делаю первым делом.", cta: "Сохрани.", duration_sec: 30, status: "ready",
  beats: [{ label: "кадр 1", text: "Будильник." }, { label: "кадр 2", text: "Вода." }, { label: "итог", text: "Улыбка." }],
};

const today: TodayView = {
  day: "2026-11-17",
  topics: (["a", "b", "c"] as const).map((color, i) => ({
    id: i + 1, title: `Тема ${i + 1}`, why: "Почему залетит.", color, source: "niche" as const,
    script: { id: 10 + i, title: `Сценарий ${i + 1}`, status: i === 0 ? "shot" as const : "ready" as const, duration_sec: 30, topic_id: i + 1 },
  })),
  extra: [],
  writing: 1,
  shot: 1,
  total: 3,
};

afterEach(cleanup);
beforeEach(() => useContent.getState().reset());

describe("content on the client (SPEC §4.7, §4.8)", () => {
  it("the teleprompter steps are the hook, every beat and the call to action", () => {
    expect(stepsOf(script).map((s) => s.label)).toEqual(["хук", "кадр 1", "кадр 2", "итог", "призыв"]);
  });

  it("scene data is read by shape; anything else is ignored", () => {
    expect(readContentScene("today", { today })).toEqual({ today });
    expect(readContentScene("shoot", { script })).toEqual({ script });
    expect(readContentScene("today", { today: { topics: "нет" } })).toBeNull();
    expect(readContentScene("scripts", null)).toBeNull();
  });

  it("the wave says «молчу, идёт съёмка» while the teleprompter is open (F-43)", () => {
    expect(waveState("listening", false, false, true)).toBe("shoot");
    expect(waveState("thinking", false, false, true)).toBe("shoot");
    expect(waveState("listening", false, false, false)).toBe("listening");
    expect(waveState("limit", false, false, true)).toBe("limit");
  });

  it("topic marks differ by shape, not only colour (§11.7)", () => {
    const { container } = render(<><TopicMark color="a" /><TopicMark color="b" /><TopicMark color="c" /></>);
    const marks = [...container.querySelectorAll("[data-topic]")];
    expect(marks.map((m) => m.className.includes("bg-accent"))).toEqual([true, false, false]);
    expect(marks[1]!.className).toContain("bg-s-ink");
    expect(marks[2]!.className).toContain("ring-2");
  });

  it("today: three topics with their scripts, «пишу…» for a pending job, and «Начать съёмку»", () => {
    act(() => useContent.getState().setToday(today));
    render(<TodayScene name="Айгерим" />);
    expect(screen.getByRole("heading", { name: "Привет, Айгерим" })).toBeTruthy();
    expect(screen.getAllByTestId("topic")).toHaveLength(3);
    expect(screen.getByText(/сценарий · ≈ 30 с · снят/)).toBeTruthy();
    expect(screen.getByTestId("writing").textContent).toContain("пишу 1 сценарий");
    expect(screen.getByRole("button", { name: "Начать съёмку" })).toBeTruthy();
  });

  it("today without topics offers to prepare them", () => {
    act(() => useContent.getState().setToday({ ...today, topics: [], writing: 0, total: 0, shot: 0 }));
    render(<TodayScene name="" />);
    expect(screen.getByRole("button", { name: "Подготовить темы" })).toBeTruthy();
  });

  it("scripts: «N сценариев готовы» with Russian plurals", () => {
    act(() => useContent.getState().setScripts({ scripts: today.topics.map((t) => t.script!), ready: 2, writing: 0 }));
    render(<ScriptsScene />);
    expect(screen.getByRole("heading", { name: "2 сценария готовы" })).toBeTruthy();
    expect(screen.getAllByTestId("script-row")).toHaveLength(3);
    cleanup();
    act(() => useContent.getState().setScripts({ scripts: [], ready: 5, writing: 0 }));
    render(<ScriptsScene />);
    expect(screen.getByRole("heading", { name: "5 сценариев готовы" })).toBeTruthy();
  });

  it("the teleprompter goes forward and back by buttons and stops at the ends", () => {
    act(() => useContent.getState().setScript(script));
    render(<ShootScene />);
    const prompter = () => screen.getByTestId("prompter").textContent;
    expect(prompter()).toBe(script.hook);
    expect(screen.getByTestId("shoot-step").textContent).toBe("Шаг 1 из 5 · хук");
    expect((screen.getByRole("button", { name: "Назад" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Дальше" }));
    expect(prompter()).toBe("Будильник.");
    for (let i = 0; i < 6; i++) act(() => useContent.getState().goStep(1));
    expect(prompter()).toBe("Сохрани.");
    expect((screen.getByRole("button", { name: "Дальше" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Назад" }));
    expect(screen.getByTestId("shoot-step").textContent).toBe("Шаг 4 из 5 · итог");
  });
});
