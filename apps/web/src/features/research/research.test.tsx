import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { readResearchScene } from "../../types/db";
import type { ResearchBar, ResearchView } from "../../types/db";
import { ResearchScene } from "./ResearchScene";
import { normalizeUsername, strongIds, useResearch } from "./store";
import { useStage } from "../stage/store";

const bar = (id: number, views: number, topic: ResearchBar["topic"] = null): ResearchBar => ({
  id, username: id % 2 ? "aidana.vlog" : "dana_kz", views, likes: 10, comments: 2, posted_at: `2026-10-${String(10 + id).padStart(2, "0")}T08:00:00Z`,
  url: `https://www.instagram.com/reel/r${id}/`, caption: `подпись ${id}`, strong: topic !== null, topic,
});

const view: ResearchView = {
  competitors: [{ username: "aidana.vlog", status: "active" }, { username: "dana_kz", status: "active" }, { username: "nobody_here_404", status: "not_found" }],
  run: { state: "done", kind: "first", started_at: "2026-11-17T03:00:00Z", finished_at: "2026-11-17T03:12:00Z", error: null },
  count: 6,
  strong: 3,
  bars: [bar(1, 1000), bar(2, 5000, "a"), bar(3, 1100), bar(4, 5200, "b"), bar(5, 900), bar(6, 4800, "c")],
  topics: (["a", "b", "c"] as const).map((color, i) => ({ id: i + 1, title: `Тема ${i + 1}`, why: "Почему залетает.", color, evidence: [2 + i * 2] })),
};

afterEach(cleanup);
beforeEach(() => useResearch.getState().reset());

describe("the research scene (SPEC F-49)", () => {
  it("usernames: @, links and case are normalized; other text is refused (F-44)", () => {
    expect(normalizeUsername("@Aidana.Vlog")).toBe("aidana.vlog");
    expect(normalizeUsername("https://www.instagram.com/dana_kz/?hl=ru")).toBe("dana_kz");
    expect(normalizeUsername("не аккаунт")).toBeNull();
  });

  it("strong reels follow the server rule: twice the median, at least five reels of the account", () => {
    const rows = [1, 2, 3, 4, 5].map((i) => ({ id: i, username: "a", views: i === 5 ? 100 : 10 }));
    expect([...strongIds(rows)]).toEqual([5]);
    expect([...strongIds(rows.slice(1))]).toEqual([]);
  });

  it("scene data is read by shape", () => {
    expect(readResearchScene({ research: view })).toEqual(view);
    expect(readResearchScene({ research: { bars: "нет" } })).toBeNull();
  });

  it("a counter, one bar per reel coloured by topic, three topics and unavailable accounts", () => {
    useResearch.getState().set(view);
    render(<ResearchScene />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("роликов конкурентов");
    const chart = screen.getByTestId("research-chart");
    expect(chart.getAttribute("aria-label")).toContain("6");
    const bars = chart.querySelectorAll("i");
    expect(bars.length).toBe(6);
    expect([...bars].map((b) => b.dataset.topic ?? "")).toEqual(["", "a", "", "b", "", "c"]);
    expect(screen.getAllByTestId("research-topic").map((li) => li.querySelector("h3")?.textContent)).toEqual(["Тема 1", "Тема 2", "Тема 3"]);
    expect(screen.getByText(/Недоступны: @nobody_here_404/)).toBeTruthy();
  });

  it("a tap on a bar shows the account, the numbers, the topic and the link to the original; no media", () => {
    useResearch.getState().set(view);
    const { container } = render(<ResearchScene />);
    fireEvent.click(container.querySelector('[data-id="4"]')!);
    const detail = screen.getByTestId("bar-detail");
    expect(detail.textContent).toContain("@dana_kz");
    expect(detail.textContent).toContain("Тема 2");
    expect(detail.querySelector("a")!.getAttribute("href")).toBe("https://www.instagram.com/reel/r4/");
    expect(detail.querySelector("a")!.getAttribute("rel")).toContain("noopener");
    expect(container.querySelectorAll("img, video").length).toBe(0);
  });

  it("the counter reaches the number within 1.2 s", () => {
    vi.useFakeTimers();
    let now = 0;
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => setTimeout(() => cb((now += 100)), 16) as unknown as number);
    vi.spyOn(performance, "now").mockImplementation(() => now);
    useResearch.getState().set(view);
    render(<ResearchScene />);
    expect(screen.getByTestId("research-count").textContent).toBe("0");
    act(() => {
      vi.advanceTimersByTime(16 * 13);
    });
    expect(screen.getByTestId("research-count").textContent).toBe("6");
    raf.mockRestore();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("«Изменить список» opens the settings on the competitors (a phone: the menu sheet's page)", () => {
    useResearch.getState().set(view);
    useStage.setState({ scene: "research", menuOpen: false, menuPage: "menu", settingsRow: null });
    render(<ResearchScene />);
    fireEvent.click(screen.getByRole("button", { name: "Изменить список" }));
    expect(useStage.getState()).toMatchObject({ scene: "research", menuOpen: true, menuPage: "settings", settingsRow: "competitors" });
  });

  it("no competitors: the scene asks to add them and shows the form", () => {
    useResearch.getState().set({ ...view, competitors: [], bars: [], count: 0, strong: 0, topics: [], run: null });
    render(<ResearchScene />);
    expect(screen.getByTestId("competitors")).toBeTruthy();
    expect(screen.getByPlaceholderText("@username")).toBeTruthy();
  });

  it("while a run goes the button is off and the state is said", () => {
    useResearch.getState().set({ ...view, run: { ...view.run!, state: "transcribing", finished_at: null } });
    render(<ResearchScene />);
    expect(screen.getByTestId("research-running").textContent).toContain("Расшифровываю");
    expect((screen.getByRole("button", { name: "Запустить разбор" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
