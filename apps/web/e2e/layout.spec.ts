// The laptop screen stands still (owner, 06.12.2026): a trackpad swipe over the sky or past the end of a panel does
// not pull the page. The browser takes the bounce rule from <html> only (one on <body> is ignored), and the app
// shell, which fits the window, turns the page's own scroll off while it is open. The mock API only: no keys, no money.
import { expect, test } from "@playwright/test";

const API = "http://localhost:54321";

test.use({ viewport: { width: 1440, height: 900 } });

test("the laptop app does not scroll or bounce: html has no overscroll and no page scroll", async ({ page }) => {
  await page.request.post(`${API}/dev/reset`);
  await page.route(/storage\.googleapis\.com/, (r) => r.abort());
  await page.goto("/");
  await expect(page.getByTestId("stage")).toBeVisible({ timeout: 40_000 });

  const root = () =>
    page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      return { overscroll: `${s.overscrollBehaviorX} ${s.overscrollBehaviorY}`, overflow: s.overflowY };
    });
  expect(await root()).toEqual({ overscroll: "none none", overflow: "hidden" });

  // a long wheel over the sky moves nothing
  await page.mouse.move(700, 880);
  await page.mouse.wheel(0, 3000);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
