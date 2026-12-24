// The sign-in page inside Telegram (F-4a): no code and no QR — the Mini App data is exchanged for a session at once;
// a person without access is sent to the bot; old data asks to reopen the app.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type Session } from "../../shared/lib/api";
import type { TgWebApp } from "../../shared/lib/telegram";

const signInWithSession = vi.fn(async (_s: Session) => {});
vi.mock("./AuthProvider", () => ({ TG_SIGNED_OUT: "lefiria.tg.out", useAuth: () => ({ status: "signed_out", signInWithSession }) }));
vi.mock("./useLoginFlow", () => ({ useLoginFlow: () => ({ state: { phase: "starting" }, retry: vi.fn() }) }));

const authTelegram = vi.fn(async (_initData: string): Promise<{ session: Session }> => ({ session: { access_token: "a", refresh_token: "r" } }));
vi.mock("../../shared/lib/api", async (orig) => ({
  ...(await orig<typeof import("../../shared/lib/api")>()),
  authTelegram: (d: string) => authTelegram(d),
}));
vi.mock("../../shared/lib/env", () => ({ readEnv: () => ({ supabaseUrl: "http://x", supabaseAnonKey: "k", botUsername: "lefiriabot" }) }));

const { AuthPage } = await import("./AuthPage");

const calls: string[] = [];
function asTelegram() {
  const app: Partial<TgWebApp> = {
    initData: "auth_date=1&hash=aa&user=%7B%22id%22%3A5%7D",
    initDataUnsafe: { user: { id: 5 } },
    isVersionAtLeast: () => true,
    setHeaderColor: () => {},
    setBackgroundColor: () => {},
    openTelegramLink: (url: string) => void calls.push(`openTelegramLink:${url}`),
    openLink: (url: string) => void calls.push(`openLink:${url}`),
    close: () => void calls.push("close"),
  };
  (window as { Telegram?: unknown }).Telegram = { WebApp: app };
}

// StrictMode as in the app (main.tsx): in development React renders and mounts twice, the sign-in must still start once.
const renderAuth = () =>
  render(
    <StrictMode>
      <MemoryRouter initialEntries={["/auth"]}>
        <Routes>
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/" element={<p>внутри</p>} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  );
const settle = () => act(async () => {});

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  sessionStorage.clear();
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
  asTelegram();
  authTelegram.mockImplementation(async () => ({ session: { access_token: "a", refresh_token: "r" } }));
});
afterEach(() => {
  cleanup();
  (window as { Telegram?: unknown }).Telegram = undefined;
  // @ts-expect-error jsdom has no matchMedia of its own
  delete window.matchMedia;
});

describe("AuthPage inside Telegram", () => {
  it("signs in by the Mini App data at once: no code, no QR, no Telegram button", async () => {
    renderAuth();
    expect(screen.queryByText(/Код на экране/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Войти через Telegram/ })).toBeNull();
    expect(screen.queryByText(/Открой в Safari или Chrome/)).toBeNull();
    await settle();
    expect(authTelegram).toHaveBeenCalledTimes(1);
    expect(authTelegram).toHaveBeenCalledWith("auth_date=1&hash=aa&user=%7B%22id%22%3A5%7D");
    expect(signInWithSession).toHaveBeenCalledWith({ access_token: "a", refresh_token: "r" });
    expect(screen.getByText("внутри")).toBeTruthy();
  });

  it("no profile → says access is by invitation; «Оставить заявку» opens the bot and closes the app", async () => {
    authTelegram.mockRejectedValue(new ApiError("no_profile", "no profile", 403));
    renderAuth();
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("по приглашениям");
    fireEvent.click(screen.getByRole("button", { name: "Оставить заявку" }));
    expect(calls).toEqual(["openTelegramLink:https://t.me/lefiriabot?start=demo", "close"]);
    expect(signInWithSession).not.toHaveBeenCalled();
  });

  it("blocked → says so, nothing to press", async () => {
    authTelegram.mockRejectedValue(new ApiError("blocked", "blocked", 403));
    renderAuth();
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("Доступ к Lefiria закрыт.");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("old or unsigned data → asks to close and open Lefiria again", async () => {
    for (const code of ["init_data_expired", "invalid_init_data"]) {
      authTelegram.mockRejectedValue(new ApiError(code, code, 401));
      renderAuth();
      await settle();
      expect(screen.getByRole("alert").textContent, code).toContain("Закрой Lefiria и открой заново");
      cleanup();
      sessionStorage.clear();
    }
  });

  it("no network → «Попробовать ещё раз» tries again and gets in", async () => {
    authTelegram.mockRejectedValueOnce(new ApiError("network", "network error", 0));
    renderAuth();
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("Не получилось войти");
    fireEvent.click(screen.getByRole("button", { name: "Попробовать ещё раз" }));
    await settle();
    expect(authTelegram).toHaveBeenCalledTimes(2);
    expect(screen.getByText("внутри")).toBeTruthy();
  });

  it("thrown back to this page right after a sign-in → waits for a press: no loop of sign-ins", async () => {
    renderAuth();
    await settle();
    expect(authTelegram).toHaveBeenCalledTimes(1);
    cleanup();
    renderAuth(); // the session did not hold: the guard sent the person here again
    await settle();
    expect(authTelegram).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Войти" })).toBeTruthy();
  });

  it("after «Выйти» the page waits for a press: it does not sign in again by itself", async () => {
    sessionStorage.setItem("lefiria.tg.out", "1");
    renderAuth();
    await settle();
    expect(authTelegram).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Войти" }));
    await settle();
    expect(authTelegram).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("lefiria.tg.out")).toBeNull();
    expect(screen.getByText("внутри")).toBeTruthy();
  });
});
