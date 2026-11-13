import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session as SbSession } from "@supabase/supabase-js";
import { supabase } from "../../shared/lib/supabase";
import type { Session } from "../../shared/lib/api";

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
      if (!alive) return;
      setSession(data.session);
      setStatus(data.session ? "signed_in" : "signed_out");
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
