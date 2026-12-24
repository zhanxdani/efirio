// The sky behind the stage follows the time of day, like the landing (decision of 05.12.2026).
// It changes at most once a minute and only when the part of the day changes: the app runs the microphone,
// VAD and the camera, so there is no animation and no per-frame style work.
import { useEffect, useState } from "react";
import { setTelegramColor } from "./telegram";

export type SkyPhase = "morning" | "day" | "evening" | "night";

/** Gradient stops, the landing's own (Hero 06:50, Camera 11:30, Send 19:00, Night 03:00). */
export const SKY: Record<SkyPhase, { top: string; bottom: string }> = {
  morning: { top: "#FFB0C8", bottom: "#FFDCA3" },
  day: { top: "#6DB2FF", bottom: "#DDF0FF" },
  evening: { top: "#FF6F9A", bottom: "#FFB877" },
  night: { top: "#0A0726", bottom: "#2A1660" },
};

/** night 21–5, morning 5–11, day 11–17, evening 17–21. */
export function skyPhase(hour: number): SkyPhase {
  if (hour >= 5 && hour < 11) return "morning";
  if (hour >= 11 && hour < 17) return "day";
  if (hour >= 17 && hour < 21) return "evening";
  return "night";
}

function setThemeColor(color: string): void {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  }
  meta.content = color;
  setTelegramColor(color);
}

/** The part of the day on this device; re-read once a minute. Keeps the browser bar the colour of the sky. */
export function useSkyPhase(): SkyPhase {
  const [phase, setPhase] = useState<SkyPhase>(() => skyPhase(new Date().getHours()));
  useEffect(() => {
    const id = setInterval(() => setPhase(skyPhase(new Date().getHours())), 60_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => setThemeColor(SKY[phase].top), [phase]);
  return phase;
}
