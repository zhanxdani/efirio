// Smarter Efi (05.12.2026): the "what we talked about" list in the settings (F-54a) and the "remember" hint line under
// the scene (F-54, design §2a).
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useChat } from "../conversation/store";
import { StageSubtitle } from "../stage/StageSubtitle";
import { DaySummaries } from "./DaySummaries";

interface Row {
  id: number;
  [k: string]: unknown;
}
const db: { tables: Record<string, Row[]>; fail: Set<string>; deleted: { table: string; id: unknown }[] } = {
  tables: {},
  fail: new Set(),
  deleted: [],
};

/** Just the chains the memory components use: select().eq().order() and delete().eq(). */
function from(table: string) {
  const result = () =>
    db.fail.has(table) ? { data: null, error: { message: "boom" } } : { data: [...(db.tables[table] ?? [])], error: null };
  const query = {
    select: () => query,
    eq: () => query,
    order: () => Promise.resolve(result()),
    delete: () => ({
      eq: (_col: string, id: unknown) => {
        db.deleted.push({ table, id });
        db.tables[table] = (db.tables[table] ?? []).filter((r) => r.id !== id);
        return Promise.resolve({ error: null });
      },
    }),
  };
  return query;
}

vi.mock("../../shared/lib/supabase", () => ({ supabase: () => ({ from }) }));
vi.mock("../auth/AuthProvider", () => ({ useAuth: () => ({ status: "signed_in", userId: "u1" }) }));

function wrap(ui: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}
const facts = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, text: `факт ${i + 1}` }));
const answered = () => act(() => {
  const id = useChat.getState().startAssistant();
  useChat.getState().appendAssistant(id, "Привет! Что снимаем?");
  useChat.getState().finishAssistant(id);
});

const HINT = "Скажи «запомни, что…» — Эфи запомнит";
const USUAL = "Нажми на волну или пиши в чате.";

beforeEach(() => {
  db.tables = { memory_facts: [], day_summaries: [] };
  db.fail = new Set();
  db.deleted = [];
  useChat.setState({ bubbles: [], subtitle: "", busy: false, turns: 0 });
});
afterEach(cleanup);

describe("the memory hint line under the scene (design §2a)", () => {
  it("shows the memory hint after Efi answered and fewer than 3 facts", async () => {
    db.tables.memory_facts = facts(2);
    wrap(<StageSubtitle />);
    answered();
    expect(await screen.findByText(HINT)).toBeTruthy();
    expect(screen.getByText("Привет! Что снимаем?")).toBeTruthy(); // Efi's last line stays on screen
  });

  it("keeps the usual line before the first answer and with 3 facts", async () => {
    db.tables.memory_facts = facts(2);
    wrap(<StageSubtitle />);
    await new Promise((r) => setTimeout(r, 20)); // the facts have loaded: 2, yet nobody has answered
    expect(screen.getByText(USUAL)).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();
    db.tables.memory_facts = facts(3);
    answered();
    act(() => useChat.setState({ subtitle: "" }));
    await waitFor(() => expect(screen.queryByText(HINT)).toBeNull());
    expect(screen.getByText(USUAL)).toBeTruthy();
  });

  it("keeps the usual line when the facts query fails", async () => {
    db.fail.add("memory_facts");
    wrap(<StageSubtitle />);
    answered();
    act(() => useChat.setState({ subtitle: "" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText(USUAL)).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();
  });

  it("refetches the facts after each answer: a third fact hides the hint", async () => {
    db.tables.memory_facts = facts(2);
    wrap(<StageSubtitle />);
    answered();
    expect(await screen.findByText(HINT)).toBeTruthy();
    db.tables.memory_facts = facts(3);
    answered();
    await waitFor(() => expect(screen.queryByText(HINT)).toBeNull());
  });
});

describe("what we talked about (F-54a)", () => {
  it("lists day summaries and forgets one", async () => {
    db.tables.day_summaries = [
      { id: 7, day: "2026-12-04", text: "Блогер снял сторис про завтрак." },
      { id: 5, day: "2026-12-02", text: "Говорили о том, как успеть снять, пока малыш спит." },
    ];
    wrap(<DaySummaries />);
    expect(screen.getByText("О чём говорили")).toBeTruthy();
    expect(await screen.findByText("Говорили о том, как успеть снять, пока малыш спит.")).toBeTruthy();
    expect(screen.getByText("пятница, 4 декабря")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Забыть: среда, 2 декабря" }));
    await waitFor(() => expect(screen.queryByText("Говорили о том, как успеть снять, пока малыш спит.")).toBeNull());
    expect(db.deleted).toEqual([{ table: "day_summaries", id: 5 }]);
    expect(screen.getByText("Блогер снял сторис про завтрак.")).toBeTruthy();
  });

  it("says when there is nothing yet", async () => {
    wrap(<DaySummaries />);
    expect(await screen.findByText("Пока пусто: сводка появится утром после разговора.")).toBeTruthy();
  });
});
