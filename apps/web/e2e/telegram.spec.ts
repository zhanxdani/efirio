// Lefiria inside Telegram as a Mini App (F-4a, F-4c): Telegram's script is replaced by a stand-in that records what
// the app asks of it. The app signs in by the launch data (no code), takes the whole window, keeps clear of Telegram's
// buttons, and stays the phone app however wide the window is. The mock API only: no keys, no money.
import { expect, test, type Page } from "@playwright/test";

const API = "http://localhost:54321";
const LAUNCH = "/#tgWebAppData=stub&tgWebAppVersion=10.1&tgWebAppPlatform=ios";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

/** What telegram.org would serve: window.Telegram.WebApp for this Telegram account, with safe areas of 40 + 50 px. */
const sdk = (userId: number) => `(() => {
  const calls = (window.__tgCalls = []);
  const rec = (name) => (...args) => void calls.push(args.length ? name + ":" + args.join(",") : name);
  const user = { id: ${userId}, first_name: "Айгерим" };
  const root = document.documentElement.style;
  root.setProperty("--tg-safe-area-inset-top", "40px");
  root.setProperty("--tg-content-safe-area-inset-top", "50px");
  window.Telegram = { WebApp: {
    initData: "auth_date=1796551200&hash=" + "a".repeat(64) + "&user=" + encodeURIComponent(JSON.stringify(user)),
    initDataUnsafe: { user }, version: "10.1", platform: "ios",
    isVersionAtLeast: () => true,
    ready: rec("ready"), expand: rec("expand"), close: rec("close"),
    disableVerticalSwipes: rec("disableVerticalSwipes"), requestFullscreen: rec("requestFullscreen"),
    enableClosingConfirmation: rec("enableClosingConfirmation"), disableClosingConfirmation: rec("disableClosingConfirmation"),
    setHeaderColor: rec("setHeaderColor"), setBackgroundColor: rec("setBackgroundColor"),
    openLink: rec("openLink"), openTelegramLink: rec("openTelegramLink"),
  } };
})();`;

/** The bridge object a Telegram webview puts on the page: without it a launch address is only a link. */
const container = () => {
  (window as unknown as { TelegramWebviewProxy: unknown }).TelegramWebviewProxy = { postEvent() {} };
};

async function openInTelegram(page: Page, userId: number, script: "served" | "blocked" = "served") {
  page.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await page.addInitScript(container);
  await page.request.post(`${API}/dev/reset`);
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("ммм")}`);
  await page.route(/storage\.googleapis\.com/, (r) => r.abort());
  await page.route(/telegram\.org\/js\/telegram-web-app\.js/, (r) =>
    script === "served" ? r.fulfill({ contentType: "text/javascript", body: sdk(userId) }) : r.abort());
  const asked: string[] = [];
  page.on("request", (r) => {
    const m = /\/functions\/v1\/(auth-[a-z]+)$/.exec(r.url());
    if (m && r.method() === "POST") asked.push(m[1]!);
  });
  await page.goto(LAUNCH);
  return asked;
}
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __tgCalls: string[] }).__tgCalls);

test("opened from Telegram: signed in by the launch data, no code; full window, clear of Telegram's buttons", async ({ page }) => {
  const sent = page.waitForRequest((r) => r.url().endsWith("/functions/v1/auth-telegram") && r.method() === "POST");
  const asked = await openInTelegram(page, 1);
  expect(((await sent).postDataJSON() as { init_data: string }).init_data).toContain("user=");
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible({ timeout: 40_000 });
  expect(asked).toEqual(["auth-telegram"]); // no code was started

  expect((await calls(page)).slice(0, 4)).toEqual(["ready", "expand", "disableVerticalSwipes", "requestFullscreen"]);
  expect((await calls(page)).some((c) => c.startsWith("setHeaderColor:#"))).toBe(true);
  await expect(page.locator("html")).toHaveClass(/\btg\b/);
  // Telegram's safe area (40) and its own buttons (50) push the app down
  expect(await page.locator("main").first().evaluate((el) => getComputedStyle(el).paddingTop)).toBe("90px");

  // a wide Telegram window (a computer) is still the phone app: no laptop columns, the page is not pinned
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible();
  await expect(page.locator("html")).not.toHaveClass(/app-fixed/);
  await page.setViewportSize({ width: 390, height: 844 });

  // our own navigation drops Telegram's launch data from the address: the app is still inside Telegram, still signed in
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible({ timeout: 40_000 });
  await expect(page.locator("html")).toHaveClass(/\btg\b/);
  expect(asked).toEqual(["auth-telegram"]);
});

test("a person without access: the request goes through the bot", async ({ page }) => {
  await openInTelegram(page, 2);
  await expect(page.getByRole("alert")).toContainText("Доступ пока по приглашениям");
  await expect(page.getByText("Код на экране")).toHaveCount(0);
  await page.getByRole("button", { name: "Оставить заявку" }).click();
  expect((await calls(page)).slice(-2)).toEqual(["openTelegramLink:https://t.me/lefiriabot?start=demo", "close"]);
});

test("links out of the app go through Telegram, not a new tab", async ({ page }) => {
  await openInTelegram(page, 1);
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible({ timeout: 40_000 });
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = "https://lefiria-landing.vercel.app/privacy/";
    a.target = "_blank";
    a.textContent = "политика";
    a.id = "out";
    document.body.appendChild(a);
  });
  const pages = page.context().pages().length;
  await page.locator("#out").evaluate((el: HTMLElement) => el.click());
  expect(await calls(page)).toContain("openLink:https://lefiria-landing.vercel.app/privacy/");
  expect(page.context().pages().length).toBe(pages);
});

test("Telegram's script does not come: «try again», not a silent browser mode", async ({ page }) => {
  const asked = await openInTelegram(page, 1, "blocked");
  await expect(page.getByRole("alert")).toContainText("Не получилось открыть Lefiria в Telegram");
  await expect(page.getByRole("button", { name: "Попробовать ещё раз" })).toBeVisible();
  await expect(page.getByText("Код на экране")).toHaveCount(0);
  expect(asked).toEqual([]);
});

test("a link with somebody's launch data in a plain browser signs nobody in: the usual code login", async ({ page }) => {
  await page.request.post(`${API}/dev/reset`);
  await page.route(/storage\.googleapis\.com/, (r) => r.abort());
  let sdkAsked = false;
  await page.route(/telegram\.org/, (r) => {
    sdkAsked = true;
    return r.fulfill({ contentType: "text/javascript", body: sdk(2) });
  });
  const asked: string[] = [];
  page.on("request", (r) => {
    const m = /\/functions\/v1\/(auth-[a-z]+)$/.exec(r.url());
    if (m && r.method() === "POST") asked.push(m[1]!);
  });
  await page.goto(LAUNCH); // no Telegram window around the page
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible({ timeout: 40_000 }); // the mock approves the code
  expect(sdkAsked).toBe(false);
  expect(asked).not.toContain("auth-telegram");
  expect(asked[0]).toBe("auth-start");
  await expect(page.locator("html")).not.toHaveClass(/\btg\b/);
});
