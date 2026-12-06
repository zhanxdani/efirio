import { create } from "zustand";
import { isDesktopNow } from "../../app/useMediaQuery";
import type { Scene } from "../../types/db";
import type { TaskCard } from "../pocket/pickTask";
import type { SettingsRow } from "../settings/SettingsPage";
import { usePocket } from "../pocket/store";

export type BreakKind = { kind: "cap"; until: string | null } | { kind: "paused" };

/** What the task scene shows (pocket Efi): the task card, «Дело сделано», «На сегодня всё», or the screen of a task
 *  that lives inside the scene (stories, an idea, a place, food). */
export type PocketView = "card" | "done" | "rest" | "stories" | "idea" | "place" | "food";

/** Tasks whose screen is a view of the task scene; the others register a starter (the reel opens the shoot scene). */
const TASK_VIEWS: Partial<Record<TaskCard["kind"], PocketView>> = { stories: "stories", idea: "idea", place: "place", food: "food" };
/** A task's own screen is open in the task scene: nothing should replace it with the task card. */
export function isTaskScreen(view: PocketView): boolean {
  return view !== "card" && view !== "done" && view !== "rest";
}

interface StageState {
  scene: Scene;
  /** F-14: exact numbers hidden, subtitles bigger, input hidden. */
  inFrame: boolean;
  /** Set by cap_reached / paused errors: the stage shows the «Перерыв» screen instead of the scene. */
  pause: BreakKind | null;
  menuOpen: boolean;
  /** The phone's menu sheet shows the menu or the settings page (pocket Efi §16). */
  menuPage: "menu" | "settings";
  /** The settings row shown open: in the sheet on a phone, in the settings scene on a laptop. */
  settingsRow: SettingsRow | null;
  chatOpen: boolean;
  toast: string | null;
  pocketView: PocketView;
  setScene: (s: Scene) => void;
  setInFrame: (v: boolean) => void;
  setPause: (p: BreakKind | null) => void;
  setMenuOpen: (v: boolean) => void;
  /** Opens the phone's menu sheet (on the menu or on the settings page) and remembers that the menu was opened. */
  openMenu: (page?: "menu" | "settings", row?: SettingsRow) => void;
  /** The settings: the sheet's settings page on a phone (the scene stays), the settings scene on a laptop. */
  openSettings: (row?: SettingsRow) => void;
  setChatOpen: (v: boolean) => void;
  showToast: (text: string | null) => void;
  setPocketView: (v: PocketView) => void;
  /** «Начать» on a task: counts its minutes and opens its screen (the screens arrive with their tasks). */
  startTask: (card: TaskCard) => void;
}

/** Screens of the tasks register here (reel, stories, idea, place, food); until one does, «Начать» only starts the clock. */
const starters: Partial<Record<TaskCard["kind"], (card: TaskCard) => void>> = {};
export function registerTaskStarter(kind: TaskCard["kind"], start: (card: TaskCard) => void): void {
  starters[kind] = start;
}

/** A screen that would lose something by leaving (the phone recorder's unsaved take) holds the scene: false keeps it,
 *  and the screen asks first. */
let leaveGuard: ((next: Scene) => boolean) | null = null;
export function setLeaveGuard(guard: ((next: Scene) => boolean) | null): void {
  leaveGuard = guard;
}

export const useStage = create<StageState>((set, get) => ({
  scene: "today",
  inFrame: false,
  pause: null,
  menuOpen: false,
  menuPage: "menu",
  settingsRow: null,
  chatOpen: false,
  toast: null,
  pocketView: "card",
  // The task scene is the phone's (pocket Efi §1): on a laptop it is today. Opening it shows the task card.
  setScene: (scene) => {
    if (scene === "settings") return get().openSettings();
    const s: Scene = scene === "task" && isDesktopNow() ? "today" : scene;
    if (s !== get().scene && leaveGuard && !leaveGuard(s)) return;
    set(s === "task" ? { scene: s, menuOpen: false, pocketView: "card" } : { scene: s, menuOpen: false });
  },
  setInFrame: (inFrame) => set({ inFrame }),
  setPause: (pause) => set({ pause }),
  setMenuOpen: (menuOpen) => set({ menuOpen }),
  openMenu: (page = "menu", row) => {
    usePocket.getState().openMenu(Date.now());
    set({ menuOpen: true, menuPage: page, settingsRow: row ?? null });
  },
  // On a phone `settings` is not a scene any more: «открой настройки» opens the sheet on the settings page.
  openSettings: (row) => {
    if (!isDesktopNow()) return get().openMenu("settings", row);
    if (get().scene !== "settings" && leaveGuard && !leaveGuard("settings")) return;
    set({ scene: "settings", menuOpen: false, settingsRow: row ?? null });
  },
  setChatOpen: (chatOpen) => set({ chatOpen }),
  showToast: (toast) => set({ toast }),
  setPocketView: (pocketView) => set({ pocketView }),
  startTask: (card) => {
    usePocket.getState().start(card.kind, Date.now());
    const view = TASK_VIEWS[card.kind];
    if (view) set({ pocketView: view });
    else starters[card.kind]?.(card);
  },
}));
