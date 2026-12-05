// Accent colour (SPEC §11.7): data-accent on <html> switches --accent and --on-accent. The choice lives in
// profiles.accent; localStorage keeps it so the colour does not flash before the profile has loaded.
import { type Accent, isAccent } from "../../types/db";

export const ACCENT_STORAGE_KEY = "efirio.accent";

/** Fuchsia, as on the landing (decision of 05.12.2026; profiles.accent has the same default). */
export const DEFAULT_ACCENT: Accent = "fuchsia";

export function readStoredAccent(): Accent | null {
  try {
    const v = localStorage.getItem(ACCENT_STORAGE_KEY);
    return isAccent(v) ? v : null;
  } catch {
    return null;
  }
}

export function applyAccent(accent: Accent, root: HTMLElement = document.documentElement): void {
  root.setAttribute("data-accent", accent);
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, accent);
  } catch {
    /* private mode: the colour still applies for this visit */
  }
}

/** Run before the first render. */
export function initAccent(): Accent {
  const accent = readStoredAccent() ?? DEFAULT_ACCENT;
  document.documentElement.setAttribute("data-accent", accent);
  return accent;
}

/** Swatch colours for the picker (same values as the CSS tokens; the ones on the stage are drawn from CSS variables). */
export const ACCENT_SWATCH: Record<Accent, string> = {
  lime: "#C6F432",
  cobalt: "#3366FF",
  violet: "#7C52FF",
  emerald: "#12B886",
  fuchsia: "#FF3D8B",
  powder: "#FFB8D2",
};
