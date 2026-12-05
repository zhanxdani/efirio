// Studio switches (laptop studio, design §3), remembered on this device only.
import { MAX_MULT, MIN_MULT } from "./prompter";

export interface StudioSettings {
  /** Reels zones over the mirror. */
  zones: boolean;
  /** The screen as a soft light for the face. */
  glow: boolean;
  /** The side of the screen the phone stands at; the text goes there. */
  phoneSide: "left" | "right";
  camera: boolean;
  mic: boolean;
  /** The ↑/↓ pace multiplier. */
  mult: number;
}

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = { zones: false, glow: false, phoneSide: "right", camera: true, mic: true, mult: 1 };
const KEY = "lefiria.studio";

export function loadStudioSettings(): StudioSettings {
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return { ...DEFAULT_STUDIO_SETTINGS };
  }
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_STUDIO_SETTINGS };
  const o = raw as Record<string, unknown>;
  const d = DEFAULT_STUDIO_SETTINGS;
  const bool = (v: unknown, def: boolean) => (typeof v === "boolean" ? v : def);
  return {
    zones: bool(o.zones, d.zones),
    glow: bool(o.glow, d.glow),
    phoneSide: o.phoneSide === "left" || o.phoneSide === "right" ? o.phoneSide : d.phoneSide,
    camera: bool(o.camera, d.camera),
    mic: bool(o.mic, d.mic),
    mult: typeof o.mult === "number" && Number.isFinite(o.mult) ? Math.min(MAX_MULT, Math.max(MIN_MULT, o.mult)) : d.mult,
  };
}

export function saveStudioSettings(s: StudioSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // private mode or full storage: the switches still work for this visit
  }
}
