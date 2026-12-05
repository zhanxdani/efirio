import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";

// The idea bank deletes with a plain RLS delete: the fake database records it.
const deleted: number[] = [];
vi.mock("../../shared/lib/supabase", () => ({
  supabase: () => ({
    from: (table: string) => ({
      delete: () => ({
        eq: (_col: string, id: number) => {
          if (table === "ideas") deleted.push(id);
          return Promise.resolve({ error: null });
        },
      }),
    }),
  }),
}));
import { readContentScene } from "../../types/db";
import type { ScriptFull, TodayView } from "../../types/db";
import { waveState } from "../stage/Stage";
import { ScriptScene, ScriptsScene, ShootScene, TodayScene, TopicMark } from "./ContentScenes";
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
  stories: [],
  topicsAt: null,
};

afterEach(cleanup);
beforeEach(() => useContent.getState().reset());

describe("content on the client (SPEC §4.7, §4.8)", () => {
  it("the teleprompter steps are the hook, every beat and the call to action", () => {
    expect(stepsOf(script).map((s) => s.label)).toEqual(["хук", "кадр 1", "кадр 2", "итог", "призыв"]);
  });

  it("scene data is read by shape; anything else is ignored", () => {
    expect(readContentScene("today", { today })).toEqual({ today });
    // a server view without stories or topicsAt (older function) gets the empty defaults
    const { stories: _s, topicsAt: _t, ...bare } = today;
    expect(readContentScene("today", { today: bare })).toEqual({ today: { ...bare, stories: [], topicsAt: null } });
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

  describe("a step split into what is shown and what is said (laptop studio)", () => {
    const split: ScriptFull = {
      ...script,
      beats: [
        { label: "кадр 1", show: "Крупно чайник", text: "Ставлю чайник." },
        { label: "нарезка", show: "Быстрая нарезка сборов", text: "" },
        { label: "одежда", text: "Показываю вещи. Говорю: утром нет сил выбирать." },
      ],
    };

    it("the script screen shows «В кадре: …» under the label and the spoken words", () => {
      act(() => useContent.getState().setScript(split));
      render(<ScriptScene />);
      const shows = screen.getAllByTestId("beat-show").map((e) => e.textContent);
      expect(shows).toEqual(["В кадре: Крупно чайник", "В кадре: Быстрая нарезка сборов", "В кадре: Показываю вещи."]);
      expect(screen.getByText("Ставлю чайник.")).toBeTruthy();
      expect(screen.getByText("утром нет сил выбирать.")).toBeTruthy();
    });

    it("the phone prompter shows the in-frame line above the words; a step without words shows what to do", () => {
      act(() => useContent.getState().setScript(split));
      render(<ShootScene />);
      act(() => useContent.getState().goStep(1));
      expect(screen.getByTestId("beat-show").textContent).toBe("В кадре: Крупно чайник");
      expect(screen.getByTestId("prompter").textContent).toBe("Ставлю чайник.");
      act(() => useContent.getState().goStep(1));
      expect(screen.getByTestId("prompter").textContent).toBe("Быстрая нарезка сборов");
      act(() => useContent.getState().goStep(1));
      expect(screen.getByTestId("beat-show").textContent).toBe("В кадре: Показываю вещи.");
      expect(screen.getByTestId("prompter").textContent).toBe("утром нет сил выбирать.");
      act(() => useContent.getState().goStep(-3));
      expect(screen.queryByTestId("beat-show")).toBeNull();
    });
  });

  describe("the idea bank in «Сценарии» (pocket Efi §6)", () => {
    const ideas = [
      { id: 3, text: "Сравнить прикорм из магазина и домашний", used_topic_id: null, created_at: "2026-12-05T08:00:00Z" },
      { id: 2, text: "Три завтрака одной рукой", used_topic_id: 41, created_at: "2026-12-03T08:00:00Z" },
      { id: 1, text: "Что в моей сумке на прогулку", used_topic_id: null, created_at: "2026-12-01T08:00:00Z" },
    ];

    it("shows «Копилка идей · N», newest first, «стала темой» for a used one", () => {
      act(() => {
        useContent.getState().setScripts({ scripts: [], ready: 0, writing: 0 });
        useContent.getState().setIdeas(ideas);
      });
      render(<ScriptsScene />);
      const block = screen.getByTestId("ideas-block");
      expect(within(block).getByRole("heading", { name: "Копилка идей · 3" })).toBeTruthy();
      const rows = within(block).getAllByTestId("idea-row");
      expect(rows.map((r) => r.querySelector("[data-idea-text]")?.textContent)).toEqual(ideas.map((i) => i.text));
      expect(rows[1]!.textContent).toContain("стала темой");
      expect(rows[0]!.textContent).not.toContain("стала темой");
    });

    it("an empty box says how to fill it", () => {
      act(() => useContent.getState().setIdeas([]));
      render(<ScriptsScene />);
      expect(within(screen.getByTestId("ideas-block")).getByRole("heading", { name: "Копилка идей · 0" })).toBeTruthy();
      expect(screen.getByText("Пока пусто. Скажи «Эфи, запомни идею: …» — и она появится здесь.")).toBeTruthy();
    });

    it("deleting an idea removes it from the box and from the list", async () => {
      deleted.length = 0;
      act(() => useContent.getState().setIdeas(ideas));
      render(<ScriptsScene />);
      const row = screen.getAllByTestId("idea-row")[1]!;
      await act(async () => void fireEvent.click(within(row).getByRole("button", { name: "Удалить идею «Три завтрака одной рукой»" })));
      await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
      expect(deleted).toEqual([2]);
      expect(screen.getAllByTestId("idea-row")).toHaveLength(2);
      expect(screen.queryByText("Три завтрака одной рукой")).toBeNull();
      expect(screen.getByRole("heading", { name: "Копилка идей · 2" })).toBeTruthy();
    });
  });
});
