// The session inside Telegram (F-4a): the phone's Telegram account decides who is signed in. A session left by another
// account is dropped; «Выйти» is remembered so the sign-in page does not sign in again by itself.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Sb = { user: { id: string; email: string }; access_token: string };
let stored: Sb | null = null;
const signOut = vi.fn(async (_opts?: { scope?: string }) => {
  stored = null;
  return { error: null };
});
vi.mock("../../shared/lib/supabase", () => ({
  supabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: stored } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      signOut: (opts?: { scope?: string }) => signOut(opts),
    },
  }),
}));

const { AuthProvider, TG_SIGNED_OUT, useAuth } = await import("./AuthProvider");

function Probe() {
  const { status, userId, signOut: out } = useAuth();
  return (
    <button onClick={() => void out()}>
      {status}:{userId ?? "-"}
    </button>
  );
}
const mount = async () => {
  render(<AuthProvider><Probe /></AuthProvider>);
  await act(async () => {});
};
const asTelegram = (id: number | null) => {
  (window as { Telegram?: unknown }).Telegram = id === null ? undefined : { WebApp: { initData: "auth_date=1&hash=aa", initDataUnsafe: { user: { id } } } };
};

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  stored = { user: { id: "u5", email: "tg_5@users.invalid" }, access_token: "t" };
});
afterEach(() => {
  cleanup();
  asTelegram(null);
});

describe("AuthProvider inside Telegram", () => {
  it("keeps the session of the same Telegram account", async () => {
    asTelegram(5);
    await mount();
    expect(screen.getByRole("button").textContent).toBe("signed_in:u5");
    expect(signOut).not.toHaveBeenCalled();
  });

  it("drops a session of another Telegram account on this phone (this device only)", async () => {
    asTelegram(6);
    await mount();
    expect(screen.getByRole("button").textContent).toBe("signed_out:-");
    expect(signOut).toHaveBeenCalledWith({ scope: "local" });
    expect(sessionStorage.getItem(TG_SIGNED_OUT)).toBeNull(); // the sign-in page signs the new account in by itself
  });

  it("does not wait for the sign-out request: a slow network cannot throw the next sign-in out later", async () => {
    signOut.mockImplementationOnce(() => new Promise(() => {})); // never answers
    asTelegram(6);
    await mount();
    expect(screen.getByRole("button").textContent).toBe("signed_out:-");
  });

  it("in a browser any stored session stays", async () => {
    await mount();
    expect(screen.getByRole("button").textContent).toBe("signed_in:u5");
  });

  it("«Выйти» inside Telegram is remembered for the tab; in a browser nothing is written", async () => {
    await mount();
    await act(async () => screen.getByRole("button").click());
    expect(sessionStorage.getItem(TG_SIGNED_OUT)).toBeNull();
    cleanup();
    stored = { user: { id: "u5", email: "tg_5@users.invalid" }, access_token: "t" };
    asTelegram(5);
    await mount();
    await act(async () => screen.getByRole("button").click());
    expect(screen.getByRole("button").textContent).toBe("signed_out:-");
    expect(sessionStorage.getItem(TG_SIGNED_OUT)).toBe("1");
  });
});
