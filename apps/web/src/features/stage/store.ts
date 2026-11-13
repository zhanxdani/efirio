import { create } from "zustand";
import type { Scene } from "../../types/db";

export type BreakKind = { kind: "cap"; until: string | null } | { kind: "paused" };

interface StageState {
  scene: Scene;
  /** F-14: exact numbers hidden, subtitles bigger, input hidden. */
  inFrame: boolean;
  /** Set by cap_reached / paused errors: the stage shows the «Перерыв» screen instead of the scene. */
  pause: BreakKind | null;
  menuOpen: boolean;
  chatOpen: boolean;
  toast: string | null;
  setScene: (s: Scene) => void;
  setInFrame: (v: boolean) => void;
  setPause: (p: BreakKind | null) => void;
  setMenuOpen: (v: boolean) => void;
  setChatOpen: (v: boolean) => void;
  showToast: (text: string | null) => void;
}

export const useStage = create<StageState>((set) => ({
  scene: "today",
  inFrame: false,
  pause: null,
  menuOpen: false,
  chatOpen: false,
  toast: null,
  setScene: (scene) => set({ scene, menuOpen: false }),
  setInFrame: (inFrame) => set({ inFrame }),
  setPause: (pause) => set({ pause }),
  setMenuOpen: (menuOpen) => set({ menuOpen }),
  setChatOpen: (chatOpen) => set({ chatOpen }),
  showToast: (toast) => set({ toast }),
}));
