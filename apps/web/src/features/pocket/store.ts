// What the phone remembers about «Дело на 10 минут» (pocket Efi, design §1, §3, §9, §10, §16). The day's lists, «Хватит
// на сегодня» and when the menu was opened live on this device (`lefiria.pocket`); skipped tasks, the background time
// and the entry point last only while the app is open.
import { create } from "zustand";
import type { TaskKind } from "./pickTask";

export const POCKET_KEY = "lefiria.pocket";
/** Back after this long in the background → the task scene opens again (design §1). */
export const RETURN_AFTER_MS = 30 * 60_000;

const KINDS: readonly TaskKind[] = ["reel", "stories", "idea", "place", "food"];

interface PocketFields {
  /** The local day the lists below belong to. */
  day: string | null;
  /** «Другое дело»: skipped tasks go to the end, in this order (this visit only). */
  skipped: TaskKind[];
  /** Tasks shown today (the ticks on «Дело сделано»). */
  offered: TaskKind[];
  done: TaskKind[];
  /** When «Начать» was pressed; the minutes of a task are counted on the device. */
  startedAt: number | null;
  /** The day «Хватит на сегодня» was pressed: the task scene does not open by itself until it ends. */
  enoughDay: string | null;
  /** When the phone menu was last opened (its dot, design §16). */
  menuOpenedAt: number | null;
  /** When the app went to the background. */
  hiddenAt: number | null;
  /** The screen of a task was opened from the task scene (its exit goes back there). */
  from: "task" | null;
  /** Minutes of the last finished task («Дело сделано»). */
  lastMinutes: number | null;
  /** A video or a story is being recorded: coming back from the background must not open the task scene. */
  recording: boolean;
}

interface PocketState extends PocketFields {
  skip: (k: TaskKind) => void;
  offer: (k: TaskKind, day: string) => void;
  start: (k: TaskKind, now: number) => void;
  /** Marks the task done and returns its minutes. */
  finish: (k: TaskKind, now: number) => number;
  enough: (day: string) => void;
  isEnough: (day: string) => boolean;
  hide: (now: number) => void;
  shouldOpenOnReturn: (now: number) => boolean;
  newDay: (day: string) => void;
  openMenu: (now: number) => void;
  setFrom: (from: "task" | null) => void;
  setRecording: (v: boolean) => void;
}

export const EMPTY_POCKET: PocketFields = {
  day: null, skipped: [], offered: [], done: [], startedAt: null, enoughDay: null, menuOpenedAt: null, hiddenAt: null, from: null,
  lastMinutes: null, recording: false,
};

const PERSISTED = ["day", "offered", "done", "startedAt", "enoughDay", "menuOpenedAt"] as const;
type Persisted = Pick<PocketFields, (typeof PERSISTED)[number]>;

const isKind = (v: unknown): v is TaskKind => typeof v === "string" && (KINDS as readonly string[]).includes(v);

/** The remembered fields that are well formed; a broken value gives none. */
export function loadPocket(): Partial<Persisted> {
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(POCKET_KEY) ?? "null");
  } catch {
    return {};
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  const out: Partial<Persisted> = {};
  const str = (v: unknown) => typeof v === "string" && v.length <= 10;
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  if (str(o.day)) out.day = o.day as string;
  if (str(o.enoughDay)) out.enoughDay = o.enoughDay as string;
  if (num(o.startedAt)) out.startedAt = o.startedAt as number;
  if (num(o.menuOpenedAt)) out.menuOpenedAt = o.menuOpenedAt as number;
  if (Array.isArray(o.offered)) out.offered = [...new Set(o.offered.filter(isKind))];
  if (Array.isArray(o.done)) out.done = [...new Set(o.done.filter(isKind))];
  return out;
}

function save(s: PocketFields): void {
  const keep: Record<string, unknown> = {};
  for (const k of PERSISTED) keep[k] = s[k];
  try {
    localStorage.setItem(POCKET_KEY, JSON.stringify(keep));
  } catch {
    // private mode or full storage: it still works for this visit
  }
}

const add = (list: TaskKind[], k: TaskKind) => (list.includes(k) ? list : [...list, k]);

export const usePocket = create<PocketState>((set, get) => {
  /** Applies a change and remembers the persisted part. */
  const put = (patch: Partial<PocketFields>) => {
    set(patch);
    save(get());
  };
  /** The lists of another day are dropped before anything is added to them. */
  const sameDay = (day: string): Partial<PocketFields> =>
    get().day === day ? {} : { day, skipped: [], offered: [], done: [] };
  return {
    ...EMPTY_POCKET,
    ...loadPocket(),
    skip: (k) => put({ skipped: [...get().skipped.filter((x) => x !== k), k] }),
    offer: (k, day) => {
      const fresh = sameDay(day);
      put({ ...fresh, offered: add(fresh.offered ?? get().offered, k) });
    },
    start: (_k, now) => put({ startedAt: now, from: "task" }),
    finish: (k, now) => {
      const at = get().startedAt;
      const minutes = at === null ? 0 : Math.max(0, Math.round((now - at) / 60_000));
      put({ startedAt: null, done: add(get().done, k), lastMinutes: minutes });
      return minutes;
    },
    enough: (day) => put({ enoughDay: day }),
    isEnough: (day) => get().enoughDay === day,
    hide: (now) => set({ hiddenAt: now }),
    shouldOpenOnReturn: (now) => {
      const h = get().hiddenAt;
      return h !== null && now - h >= RETURN_AFTER_MS;
    },
    newDay: (day) => {
      const fresh = sameDay(day);
      if (Object.keys(fresh).length) put(fresh);
    },
    openMenu: (now) => put({ menuOpenedAt: now }),
    setFrom: (from) => set({ from }),
    setRecording: (recording) => set({ recording }),
  };
});
