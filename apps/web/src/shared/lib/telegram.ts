// Lefiria inside Telegram as a Mini App (F-4a, F-4c): the same site, opened by Telegram in its own window. Telegram's
// script is loaded only on such a launch, so a browser never waits for telegram.org. Checked against «Telegram Mini
// Apps» (Bot API 10.1): every call is gated by the version of the Telegram that opened us.

export interface TgWebApp {
  /** The signed launch data: the server checks it (auth-telegram). Empty outside Telegram. */
  initData: string;
  /** The same data, parsed and NOT checked: never a proof of who the person is. */
  initDataUnsafe: { user?: { id?: number } };
  version: string;
  platform: string;
  isVersionAtLeast(version: string): boolean;
  ready(): void;
  expand(): void;
  close(): void;
  disableVerticalSwipes(): void;
  requestFullscreen(): void;
  enableClosingConfirmation(): void;
  disableClosingConfirmation(): void;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  openLink(url: string): void;
  openTelegramLink(url: string): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
  }
}

/** «Place the script in the <head> before any other scripts» — we load it before the app starts instead. */
const SDK_URL = "https://telegram.org/js/telegram-web-app.js?65";
const SDK_TIMEOUT_MS = 8000;
const FLAG = "lefiria.tg";

type FlagStore = Pick<Storage, "getItem" | "setItem">;

/** What only a Telegram window has: its bridge to the app (`TelegramWebviewProxy` in the phone and desktop clients,
 *  `external.notify` in old ones) or a frame around the page (Telegram Web). The in-app browser for links has
 *  neither (it has `TelegramWebview`): a page opened there is not a Mini App. */
export interface TelegramHost {
  TelegramWebviewProxy?: unknown;
  external?: unknown;
  parent?: unknown;
  self?: unknown;
}

export function hasTelegramContainer(win: TelegramHost = window as unknown as TelegramHost): boolean {
  try {
    if (win.TelegramWebviewProxy !== undefined) return true;
    if (typeof win.external === "object" && win.external !== null && "notify" in win.external) return true;
    return win.parent != null && win.parent !== win.self;
  } catch {
    return false;
  }
}

/** Telegram opened the page as a Mini App: it puts the launch data into the address fragment. The answer is kept for
 *  the tab, because our own navigation drops the fragment. The address alone proves nothing: a link with somebody's
 *  launch data, opened in a plain browser, must not sign that somebody in — so a Telegram window is required too. */
export function isTelegramLaunch(loc: Pick<Location, "hash"> = window.location, storage?: FlagStore, host?: TelegramHost): boolean {
  if (!hasTelegramContainer(host)) return false;
  const launched = loc.hash.includes("tgWebAppData=");
  try {
    const st = storage ?? sessionStorage; // reading it can throw where cookies are blocked
    if (launched) st.setItem(FLAG, "1");
    return launched || st.getItem(FLAG) === "1";
  } catch {
    return launched;
  }
}

/** Loads Telegram's script. false: it did not come (no network to telegram.org). The tag is taken away then: a
 *  script that arrives later must not turn the page into a Mini App in the middle of a session. */
export function loadTelegramSdk(): Promise<boolean> {
  return new Promise((resolve) => {
    const s = document.createElement("script");
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!ok) s.remove();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), SDK_TIMEOUT_MS);
    s.src = SDK_URL;
    s.onload = () => done(true);
    s.onerror = () => done(false);
    document.head.appendChild(s);
  });
}

/** Before the app is drawn. "browser": not Telegram, nothing loaded. "ready": inside Telegram, set up. "failed":
 *  Telegram opened us but its script or launch data did not come — the app must not start as if it were a browser
 *  (recording, the layout and the account all depend on knowing we are inside Telegram). */
export async function prepareTelegram(load: () => Promise<boolean> = loadTelegramSdk, launched: () => boolean = isTelegramLaunch): Promise<"browser" | "ready" | "failed"> {
  if (!launched()) return "browser";
  if (!(await load()) || !tg()) return "failed";
  setupTelegram();
  return "ready";
}

/** The Mini App, or null in a browser (the script without launch data is not a Mini App). */
export function tg(): TgWebApp | null {
  const app = typeof window === "undefined" ? undefined : window.Telegram?.WebApp;
  return app && typeof app.initData === "string" && app.initData.length > 0 ? app : null;
}

export function inTelegram(): boolean {
  return tg() !== null;
}

/** Whose Telegram this is, as Telegram says without proof: enough to notice a session of another account. */
export function tgUserId(): number | null {
  const id = tg()?.initDataUnsafe?.user?.id;
  return typeof id === "number" && Number.isSafeInteger(id) && id > 0 ? id : null;
}

const isTelegramHost = (url: string) => {
  try {
    const h = new URL(url).hostname;
    return h === "t.me" || h === "telegram.me";
  } catch {
    return false;
  }
};

/** A link out of the app: inside Telegram a new tab does not exist, Telegram opens it itself. */
export function openExternal(url: string): void {
  const app = tg();
  if (!app) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  if (isTelegramHost(url)) app.openTelegramLink(url);
  else app.openLink(url);
}

let linksHooked = false;
function hookLinks(): void {
  if (linksHooked) return;
  linksHooked = true;
  document.addEventListener(
    "click",
    (e) => {
      if (!tg() || !(e.target instanceof Element)) return;
      const a = e.target.closest("a");
      if (!a || a.target !== "_blank" || !/^https?:/i.test(a.href)) return;
      e.preventDefault();
      openExternal(a.href);
    },
    true,
  );
}

const PHONES = new Set(["ios", "android"]);

/** Telegram's window dressing is optional: an old or odd client must never break the app itself. */
function dress(app: TgWebApp, since: string, fn: (app: TgWebApp) => void): void {
  try {
    if (app.isVersionAtLeast(since)) fn(app);
  } catch {
    // the app works without it
  }
}

/** Once, before the app is drawn: tell Telegram we are ready and make the window ours. */
export function setupTelegram(): void {
  const app = tg();
  if (!app) return;
  document.documentElement.classList.add("tg");
  dress(app, "6.0", (a) => {
    a.ready();
    a.expand();
  });
  // A swipe down closes a Mini App; ours scrolls the scene with the same gesture.
  dress(app, "7.7", (a) => a.disableVerticalSwipes());
  // Full screen on a phone only: on a computer the Mini App stays a phone-sized window, the studio lives in a browser.
  if (PHONES.has(app.platform)) dress(app, "8.0", (a) => a.requestFullscreen());
  hookLinks();
}

/** «Точно закрыть?» from Telegram itself while a take is not saved. */
export function setClosingConfirmation(on: boolean): void {
  const app = tg();
  if (app) dress(app, "6.2", (a) => (on ? a.enableClosingConfirmation() : a.disableClosingConfirmation()));
}

/** Telegram's header and the strip behind the page take the sky's colour (any colour since Bot API 6.9). */
export function setTelegramColor(color: string): void {
  const app = tg();
  if (!app) return;
  dress(app, "6.9", (a) => {
    a.setHeaderColor(color);
    a.setBackgroundColor(color);
  });
}

/** The system «Поделиться» takes a video file here. Inside Telegram it is the only way to keep a take: a download
 *  from memory does not work there, and Telegram's own download wants a file on a server (we keep none). */
export function canShareFiles(nav: Partial<Pick<Navigator, "share" | "canShare">> = navigator): boolean {
  try {
    if (typeof nav.share !== "function" || typeof nav.canShare !== "function") return false;
    return nav.canShare({ files: [new File([""], "lefiria.mp4", { type: "video/mp4" })] });
  } catch {
    return false;
  }
}
