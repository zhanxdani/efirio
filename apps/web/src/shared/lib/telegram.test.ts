import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canShareFiles,
  hasTelegramContainer,
  isTelegramLaunch,
  loadTelegramSdk,
  openExternal,
  prepareTelegram,
  setClosingConfirmation,
  setTelegramColor,
  setupTelegram,
  tg,
  tgUserId,
  type TelegramHost,
  type TgWebApp,
} from "./telegram";

function fakeApp(over: Partial<TgWebApp> = {}, version = "10.1"): TgWebApp & { calls: string[] } {
  const calls: string[] = [];
  const rec = (name: string) => (...args: unknown[]) => void calls.push(args.length ? `${name}:${args.join(",")}` : name);
  const ge = (v: string) => {
    const [a = 0, b = 0] = version.split(".").map(Number);
    const [c = 0, d = 0] = v.split(".").map(Number);
    return a > c || (a === c && b >= d);
  };
  return {
    calls,
    initData: "auth_date=1&hash=aa&user=%7B%22id%22%3A5%7D",
    initDataUnsafe: { user: { id: 5 } },
    version,
    platform: "ios",
    isVersionAtLeast: ge,
    ready: rec("ready"),
    expand: rec("expand"),
    close: rec("close"),
    disableVerticalSwipes: rec("disableVerticalSwipes"),
    requestFullscreen: rec("requestFullscreen"),
    enableClosingConfirmation: rec("enableClosingConfirmation"),
    disableClosingConfirmation: rec("disableClosingConfirmation"),
    setHeaderColor: rec("setHeaderColor"),
    setBackgroundColor: rec("setBackgroundColor"),
    openLink: rec("openLink"),
    openTelegramLink: rec("openTelegramLink"),
    ...over,
  };
}

function install(app: TgWebApp | undefined) {
  (window as { Telegram?: { WebApp?: TgWebApp } }).Telegram = app ? { WebApp: app } : undefined;
}

afterEach(() => {
  install(undefined);
  document.documentElement.classList.remove("tg");
  document.body.innerHTML = "";
  sessionStorage.clear();
  vi.restoreAllMocks();
});

/** What a Telegram webview gives the page besides the address: its bridge object. */
const INSIDE = { TelegramWebviewProxy: { postEvent: () => {} } };

describe("hasTelegramContainer", () => {
  it("a Telegram webview (bridge object), an old client (external.notify) or a frame (Telegram Web); not a plain tab", () => {
    const top = {} as Window;
    expect(hasTelegramContainer({ parent: top, self: top })).toBe(false);
    expect(hasTelegramContainer({ ...INSIDE })).toBe(true);
    expect(hasTelegramContainer({ external: { notify: () => {} } })).toBe(true);
    expect(hasTelegramContainer({ parent: {} as Window, self: top })).toBe(true);
    // Telegram's in-app browser (a link tapped in a chat) is not a Mini App
    expect(hasTelegramContainer({ TelegramWebview: {}, parent: top, self: top } as TelegramHost)).toBe(false);
  });
});

describe("isTelegramLaunch", () => {
  it("is true when Telegram put its launch data in the address, and stays true after a reload without it", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(isTelegramLaunch({ hash: "" }, storage, INSIDE)).toBe(false);
    expect(isTelegramLaunch({ hash: "#t=abcdef0123456789" }, storage, INSIDE)).toBe(false);
    expect(isTelegramLaunch({ hash: "#tgWebAppData=user%3D1&tgWebAppVersion=10.1&tgWebAppPlatform=ios" }, storage, INSIDE)).toBe(true);
    expect(isTelegramLaunch({ hash: "" }, storage, INSIDE)).toBe(true);
  });

  it("a link with someone's launch data opened in a plain browser tab is not a launch: nobody is signed in by a link", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const top = {} as Window;
    expect(isTelegramLaunch({ hash: "#tgWebAppData=user%3D666&tgWebAppVersion=10.1" }, storage, { parent: top, self: top })).toBe(false);
    expect(store.size).toBe(0); // and the tab is not marked
    expect(isTelegramLaunch({ hash: "#tgWebAppData=user%3D666" })).toBe(false); // jsdom itself is a plain tab
  });

  it("a browser where reading sessionStorage itself throws (cookies blocked) is survived", () => {
    const original = Object.getOwnPropertyDescriptor(window, "sessionStorage")!;
    Object.defineProperty(window, "sessionStorage", { configurable: true, get: () => { throw new DOMException("denied", "SecurityError"); } });
    try {
      expect(isTelegramLaunch({ hash: "" })).toBe(false);
      expect(isTelegramLaunch({ hash: "#tgWebAppData=x" }, undefined, INSIDE)).toBe(true);
    } finally {
      Object.defineProperty(window, "sessionStorage", original);
    }
  });

  it("a browser that forbids storage still answers by the address", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(isTelegramLaunch({ hash: "#tgWebAppData=x" }, broken, INSIDE)).toBe(true);
    expect(isTelegramLaunch({ hash: "" }, broken, INSIDE)).toBe(false);
  });
});

describe("prepareTelegram (before the app is drawn)", () => {
  const launch = () => true;
  it("a browser: nothing is loaded", async () => {
    const load = vi.fn(async () => true);
    expect(await prepareTelegram(load, () => false)).toBe("browser");
    expect(load).not.toHaveBeenCalled();
  });

  it("a Telegram launch: the script comes, the window is set up", async () => {
    const app = fakeApp();
    expect(await prepareTelegram(async () => (install(app), true), launch)).toBe("ready");
    expect(app.calls[0]).toBe("ready");
  });

  it("a Telegram launch without Telegram's script is a failure, never a silent browser mode", async () => {
    expect(await prepareTelegram(async () => false, launch)).toBe("failed");
    // the script came but carries no launch data (the address lost it and Telegram did not restore it)
    expect(await prepareTelegram(async () => (install(fakeApp({ initData: "" })), true), launch)).toBe("failed");
    expect(document.documentElement.classList.contains("tg")).toBe(false);
  });
});

describe("loadTelegramSdk", () => {
  it("gives up after 8 seconds and takes its script tag away: a late arrival must not switch modes mid-session", async () => {
    vi.useFakeTimers();
    try {
      const done = loadTelegramSdk();
      expect(document.head.querySelector('script[src*="telegram-web-app.js"]')).not.toBeNull();
      await vi.advanceTimersByTimeAsync(8000);
      expect(await done).toBe(false);
      expect(document.head.querySelector('script[src*="telegram-web-app.js"]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("tg", () => {
  it("is null in a browser: the script may be on the page, but without launch data it is not a Mini App", () => {
    expect(tg()).toBeNull();
    install(fakeApp({ initData: "" }));
    expect(tg()).toBeNull();
    expect(tgUserId()).toBeNull();
  });

  it("gives the app and the Telegram id inside Telegram", () => {
    install(fakeApp());
    expect(tg()).not.toBeNull();
    expect(tgUserId()).toBe(5);
    install(fakeApp({ initDataUnsafe: {} }));
    expect(tgUserId()).toBeNull();
  });
});

describe("setupTelegram", () => {
  it("on a phone: ready, full height, no swipe-to-close, full screen; marks the page", () => {
    const app = fakeApp();
    install(app);
    setupTelegram();
    expect(app.calls).toEqual(["ready", "expand", "disableVerticalSwipes", "requestFullscreen"]);
    expect(document.documentElement.classList.contains("tg")).toBe(true);
  });

  it("on a computer the window is left as Telegram made it: no full screen", () => {
    for (const platform of ["tdesktop", "macos", "weba", "webk"]) {
      const app = fakeApp({ platform });
      install(app);
      setupTelegram();
      expect(app.calls, platform).toEqual(["ready", "expand", "disableVerticalSwipes"]);
    }
  });

  it("an old Telegram gets only what it knows", () => {
    const app = fakeApp({}, "7.6");
    install(app);
    setupTelegram();
    expect(app.calls).toEqual(["ready", "expand"]);
    const mid = fakeApp({}, "7.10");
    install(mid);
    setupTelegram();
    expect(mid.calls).toEqual(["ready", "expand", "disableVerticalSwipes"]);
  });

  it("does nothing in a browser", () => {
    setupTelegram();
    expect(document.documentElement.classList.contains("tg")).toBe(false);
  });

  it("links that open a new tab go through Telegram: t.me inside it, the rest in the phone's browser", () => {
    const app = fakeApp();
    install(app);
    setupTelegram();
    app.calls.length = 0;
    document.body.innerHTML = `
      <a id="out" href="https://lefiria-landing.vercel.app/privacy/" target="_blank"><span>Политика</span></a>
      <a id="bot" href="https://t.me/lefiriabot?start=demo" target="_blank">Бот</a>
      <a id="same" href="#inside">Внутри</a>`;
    const click = (sel: string) => {
      const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
      document.querySelector(sel)!.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    expect(click("#out span")).toBe(true);
    expect(click("#bot")).toBe(true);
    expect(click("#same")).toBe(false);
    expect(app.calls).toEqual(["openLink:https://lefiria-landing.vercel.app/privacy/", "openTelegramLink:https://t.me/lefiriabot?start=demo"]);
  });
});

describe("helpers", () => {
  it("openExternal: Telegram's own way inside Telegram, a new tab in a browser", () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    openExternal("https://example.com/a");
    expect(open).toHaveBeenCalledWith("https://example.com/a", "_blank", "noopener,noreferrer");
    const app = fakeApp();
    install(app);
    openExternal("https://example.com/a");
    openExternal("https://t.me/lefiriabot");
    expect(app.calls).toEqual(["openLink:https://example.com/a", "openTelegramLink:https://t.me/lefiriabot"]);
  });

  it("setClosingConfirmation asks before closing while a take is unsaved; quiet in a browser and in an old Telegram", () => {
    setClosingConfirmation(true); // a browser: nothing to call
    const app = fakeApp();
    install(app);
    setClosingConfirmation(true);
    setClosingConfirmation(false);
    expect(app.calls).toEqual(["enableClosingConfirmation", "disableClosingConfirmation"]);
    const old = fakeApp({}, "6.1");
    install(old);
    setClosingConfirmation(true);
    expect(old.calls).toEqual([]);
  });

  it("setTelegramColor paints Telegram's header and background in the sky's colour", () => {
    const app = fakeApp();
    install(app);
    setTelegramColor("#FFB0C8");
    expect(app.calls).toEqual(["setHeaderColor:#FFB0C8", "setBackgroundColor:#FFB0C8"]);
    const old = fakeApp({}, "6.0");
    install(old);
    setTelegramColor("#FFB0C8");
    expect(old.calls).toEqual([]);
  });

  it("a Telegram that misbehaves never breaks the app: its window dressing is optional", () => {
    const boom = () => {
      throw new Error("WebAppMethodUnsupported");
    };
    install(fakeApp({ setHeaderColor: boom, enableClosingConfirmation: boom, disableVerticalSwipes: boom, requestFullscreen: boom }));
    expect(() => setTelegramColor("#FFB0C8")).not.toThrow();
    expect(() => setClosingConfirmation(true)).not.toThrow();
    expect(() => setupTelegram()).not.toThrow();
    expect(document.documentElement.classList.contains("tg")).toBe(true);
    // a cut-down object (no version check at all) is survived too
    (window as { Telegram?: unknown }).Telegram = { WebApp: { initData: "auth_date=1&hash=aa" } };
    expect(() => setTelegramColor("#FFB0C8")).not.toThrow();
    expect(() => setClosingConfirmation(false)).not.toThrow();
  });

  it("canShareFiles: only when the system «Поделиться» takes a video file", () => {
    expect(canShareFiles({})).toBe(false);
    expect(canShareFiles({ share: async () => {}, canShare: () => true })).toBe(true);
    expect(canShareFiles({ share: async () => {}, canShare: () => false })).toBe(false);
    expect(
      canShareFiles({
        share: async () => {},
        canShare: () => {
          throw new Error("no");
        },
      }),
    ).toBe(false);
  });
});
