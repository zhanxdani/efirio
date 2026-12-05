// The laptop studio in Chromium (design §1–§7): «Начать съёмку» opens it full screen on «Проверь кадр»; the prompter
// follows the reading (the mock aligns the heard phrase with the script, as voice-turn does); «снято» by voice
// ends the take; arrows go through the steps; nothing scrolls at 1024×640. The mock API only: no keys, no money.
import { expect, test, type Page } from "@playwright/test";

const API = "http://localhost:54321";

async function openStudio(page: Page) {
  page.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await page.request.post(`${API}/dev/reset`);
  // nothing the mock recognizer hears moves anything until a test says what it hears
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("ммм")}`);
  await page.route(/storage\.googleapis\.com/, (r) => r.abort());
  await page.goto("/");
  await expect(page.getByTestId("stage")).toBeVisible({ timeout: 40_000 });
  await page.request.post(`${API}/dev/content?preset=today`);
  await page.getByRole("button", { name: /^Сегодня/ }).first().click();
  await page.getByTestId("scene-today").getByRole("button", { name: "Начать съёмку" }).click();
  await expect(page.getByTestId("studio")).toBeVisible();
}

/** The word on the reading line of the prompter. */
async function currentWord(page: Page): Promise<number> {
  return Number(await page.getByTestId("prompter").locator('[data-testid="pw"].current').getAttribute("data-w"));
}

type Turn = { mode?: string; pos?: number | null; position?: number | null; command?: string | null; frameBytes: number };

test.use({ viewport: { width: 1440, height: 900 } });

test("the studio: check the frame, the prompter follows the reading, «снято» ends the take, «Ещё дубль», arrows to the end", async ({ page }) => {
  await openStudio(page);

  // «Проверь кадр»: the mock's line, three checks, three marks on the mirror
  await expect(page.getByRole("heading", { name: "Проверь кадр" })).toBeVisible();
  await expect(page.getByText("Почти идеально! Убери кружку слева — и начинаем.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("pin")).toHaveCount(3);
  await page.getByRole("button", { name: "Начать дубль" }).click();
  await expect(page.getByTestId("prompter").getByTestId("pw").first()).toBeVisible();
  await expect(page.getByTestId("mirror")).toContainText("дубль 1");
  const bubbles = await page.getByRole("log").getByRole("listitem").count();

  // the mock «hears» the whole of «кадр 1»: the prompter moves past the start of the second step
  const second = Number(await page.getByTestId("prompter").locator(".studio-step").nth(1).getByTestId("pw").first().getAttribute("data-w"));
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("вот с чего начинается моё утро")}`);
  await expect.poll(() => currentWord(page), { timeout: 30_000 }).toBeGreaterThan(second);
  const turns = (await (await page.request.get(`${API}/dev/turns`)).json()) as Turn[];
  const read = turns.filter((t) => t.mode === "shoot" && t.position !== null && t.position !== undefined);
  expect(read.length).toBeGreaterThan(0);
  expect(typeof read[0]!.pos).toBe("number");
  expect(read[0]!.frameBytes).toBe(0);
  expect(read[0]!.command ?? null).toBeNull();
  // Efi says nothing in the studio: no new lines in the conversation
  expect(await page.getByRole("log").getByRole("listitem").count()).toBe(bubbles);

  // «снято» by voice: the take is done
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("снято")}`);
  await expect(page.getByText(/^Дубль 1 снят · \d+:\d\d$/)).toBeVisible({ timeout: 30_000 });
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("ммм")}`);
  await page.getByRole("button", { name: "Ещё дубль" }).click();
  await expect(page.getByTestId("mirror")).toContainText("дубль 2");

  // arrows through the five steps: the last → ends the take
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await expect(page.getByText(/^Дубль 2 снят · \d+:\d\d$/)).toBeVisible();
  await expect(page.getByTestId("take-step")).toHaveCount(5);
});

test("at 1024×640 the studio fits the screen: no page scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 640 });
  await openStudio(page);
  await expect(page.getByText("Почти идеально! Убери кружку слева — и начинаем.")).toBeVisible({ timeout: 20_000 });
  const fits = () => page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight && document.documentElement.scrollWidth <= window.innerWidth);
  expect(await fits()).toBe(true);
  await page.getByRole("button", { name: "Начать дубль" }).click();
  await expect(page.getByTestId("prompter").getByTestId("pw").first()).toBeVisible();
  expect(await fits()).toBe(true);
});
