import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, authPoll, authStart, type DeviceStart, type Session } from "../../shared/lib/api";

export type LoginPhase =
  | { phase: "starting" }
  | { phase: "waiting"; start: DeviceStart }
  | { phase: "denied" }
  | { phase: "expired" }
  | { phase: "error"; code: string };

export const POLL_MS = 2000;

/** F-3: creates a login request, shows its code, polls until the bot approves it. */
export function useLoginFlow(onSession: (s: Session) => void | Promise<void>, pollMs = POLL_MS) {
  const [state, setState] = useState<LoginPhase>({ phase: "starting" });
  const alive = useRef(true);
  const attempt = useRef(0);
  const cb = useRef(onSession);
  cb.current = onSession;

  const begin = useCallback(async () => {
    const mine = ++attempt.current;
    setState({ phase: "starting" });
    let start: DeviceStart;
    try {
      start = await authStart();
    } catch (e) {
      if (alive.current && mine === attempt.current) setState({ phase: "error", code: e instanceof ApiError ? e.code : "unknown" });
      return;
    }
    if (!alive.current || mine !== attempt.current) return;
    setState({ phase: "waiting", start });

    const expiresAt = new Date(start.expires_at).getTime();
    while (alive.current && mine === attempt.current) {
      await new Promise((r) => setTimeout(r, pollMs));
      if (!alive.current || mine !== attempt.current) return;
      if (Date.now() > expiresAt + 5000) {
        setState({ phase: "expired" });
        return;
      }
      try {
        const res = await authPoll(start.public_id, start.secret);
        if (res.status === "approved") {
          await cb.current(res.session);
          return;
        }
        if (res.status === "denied" || res.status === "expired") {
          setState({ phase: res.status });
          return;
        }
      } catch (e) {
        // A hiccup in the network must not kill the login: try again on the next tick, unless the request is gone.
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
          setState({ phase: "expired" });
          return;
        }
      }
    }
  }, [pollMs]);

  useEffect(() => {
    alive.current = true;
    void begin();
    return () => {
      alive.current = false;
    };
  }, [begin]);

  return { state, retry: begin };
}
