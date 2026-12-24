import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session as SbSession } from "@supabase/supabase-js";
import { supabase } from "../../shared/lib/supabase";
import type { Session } from "../../shared/lib/api";
import { inTelegram, tgUserId } from "../../shared/lib/telegram";

/** Set by «Выйти» inside Telegram: the sign-in page then waits for a press instead of signing in again (F-4a). */
export const TG_SIGNED_OUT = "lefiria.tg.out";

/** Inside Telegram the phone's Telegram account decides who is signed in: a session left by another account is not ours. */
function foreignSession(s: SbSession | null): boolean {
  const id = tgUserId();
  return s !== null && id !== null && s.user.email !== `tg_${id}@users.invalid`;
}

type Status = "loading" | "signed_out" | "signed_in";

interface AuthContextValue {
  status: Status;
  userId: string | null;
  accessToken: string | null;
  /** Stores a session obtained from auth-poll or auth-exchange. */
  signInWithSession: (s: Session) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SbSession | null>(null);
  const [status, setStatus] = useState<Status>("loading");

  useEffect(() => {
    const sb = supabase();
    let alive = true;
    void sb.auth.getSession().then(({ data }) => {
      let current = data.session;
      if (foreignSession(current)) {
        // Only this phone forgets it: the other account stays signed in elsewhere. Not awaited: the request can be
        // slow, and its late answer must not throw out the sign-in that follows.
        void sb.auth.signOut({ scope: "local" });
        current = null;
      }
      if (!alive) return;
      setSession(current);
      setStatus(current ? "signed_in" : "signed_out");
    });
    const { data: sub } = sb.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      setStatus(next ? "signed_in" : "signed_out");
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const signInWithSession = useCallback(async (s: Session) => {
    const { data, error } = await supabase().auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token });
    if (error || !data.session) throw new Error(error?.message ?? "could not store the session");
    setSession(data.session);
    setStatus("signed_in");
  }, []);

  const signOut = useCallback(async () => {
    if (inTelegram()) {
      try {
        sessionStorage.setItem(TG_SIGNED_OUT, "1");
      } catch {
        // no storage: the sign-in page signs in again by itself, one press on «Выйти» more
      }
    }
    await supabase().auth.signOut();
    setSession(null);
    setStatus("signed_out");
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ status, userId: session?.user.id ?? null, accessToken: session?.access_token ?? null, signInWithSession, signOut }),
    [status, session, signInWithSession, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
