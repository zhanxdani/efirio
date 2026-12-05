import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthPage } from "./AuthPage";

vi.mock("./AuthProvider", () => ({ useAuth: () => ({ status: "signed_out", signInWithSession: vi.fn() }) }));
vi.mock("./useLoginFlow", () => ({
  useLoginFlow: () => ({
    state: {
      phase: "waiting",
      start: { public_id: "p1", secret: "s1", match_code: "47", tg_link: "https://t.me/lefiriabot?start=login_p1", expires_at: "2099-01-01T00:00:00Z" },
    },
    retry: vi.fn(),
  }),
}));

function asLaptop(laptop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: laptop,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

const renderAuth = () => render(<MemoryRouter><AuthPage /></MemoryRouter>);

afterEach(() => {
  cleanup();
  // @ts-expect-error jsdom has no matchMedia of its own
  delete window.matchMedia;
});

describe("AuthPage", () => {
  it("on a phone: no QR code, the code, three steps and the Telegram button (decision of 05.12.2026)", () => {
    asLaptop(false);
    renderAuth();
    expect(screen.queryByRole("img", { name: /QR/ })).toBeNull();
    expect(screen.getByLabelText("Код на экране: 47")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText(/В боте выбери код/)).toBeTruthy();
    const button = screen.getByRole("link", { name: /Войти через Telegram/ });
    expect(button.getAttribute("href")).toBe("https://t.me/lefiriabot?start=login_p1");
  });

  it("on a laptop: the QR code stays, to scan with the phone", () => {
    asLaptop(true);
    renderAuth();
    expect(screen.getByRole("img", { name: /QR/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Войти через Telegram/ })).toBeTruthy();
  });
});
