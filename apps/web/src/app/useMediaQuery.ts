import { useEffect, useState } from "react";
import { inTelegram } from "../shared/lib/telegram";

export function useMediaQuery(query: string): boolean {
  const get = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return matches;
}

/** The laptop layout starts at 1024 px (SPEC N-2). */
export const DESKTOP_QUERY = "(min-width: 1024px)";

/** The same check outside React (stores, event handlers): a laptop-wide window right now. Inside Telegram the app is
 *  always the phone one (F-4c): the studio lives in a browser. */
export function isDesktopNow(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(DESKTOP_QUERY).matches && !inTelegram();
}

/** The QR code is shown only where there is a mouse and room for it: a laptop; a phone gets the Telegram button (05.12.2026). */
export const LAPTOP_LOGIN_QUERY = "(min-width: 1024px) and (pointer: fine)";
