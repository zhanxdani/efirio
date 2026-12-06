// «Эфи в кармане» on a phone in Chromium (pocket Efi design §1–§16): the menu and the settings inside it; the task
// scene's tasks one after another — a reel take saved to the phone, three stories, an idea by voice; a place with the
// rear camera; food by photo at lunch time. The fake camera is Chromium's test pattern, the fake microphone plays
// e2e/fixtures/phrase.wav. The mock API only: no keys, no money.
import { statSync } from "node:fs";
import { expect, test, type Download, type Page } from "@playwright/test";

const API = "http://localhost:54321";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function signIn(page: Page, prepare?: () => Promise<void>) {
  page.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await page.request.post(`${API}/dev/reset`);
  // nothing the mock recognizer hears does anything until a test says what it hears
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("ммм")}`);
  await prepare?.();
  await page.route(/storage\.googleapis\.com/, (r) => r.abort());
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible({ timeout: 40_000 });
}

/** A video file came down (Chromium has no share sheet). Its name is not checked here: headless Chromium on Linux
 *  turns a non-ASCII download name into «download» (the name itself: videoFileName in recorder.test.ts). */
async function savedVideo(d: Promise<Download>) {
  const file = await (await d).path();
  expect(statSync(file).size).toBeGreaterThan(0);
}

const openMenu = async (page: Page) => {
  await page.getByRole("button", { name: "Меню" }).click();
  return page.getByRole("dialog");
};

test("the menu opens a scene; «Все настройки» → «Характер» → «с юмором» is saved", async ({ page }) => {
  await signIn(page);
  let menu = await openMenu(page);
  await expect(menu.getByTestId(/^menu-scene-/)).toHaveCount(6);
  await menu.getByTestId("menu-scene-ration").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("Это не медицинская рекомендация").first()).toBeVisible();

  menu = await openMenu(page);
  await menu.getByRole("button", { name: /Все настройки/ }).click();
  await expect(menu.getByRole("heading", { name: "Настройки" })).toBeVisible();
  await menu.getByRole("button", { name: /Характер/ }).click();
  // the radio follows the profile (set at once, before the server answers): click, then it is checked
  const sarcastic = menu.getByRole("radio", { name: "с юмором" });
  await sarcastic.click();
  await expect(sarcastic).toBeChecked();
  await expect.poll(async () => ((await (await page.request.get(`${API}/rest/v1/profiles`)).json()) as { tone: string }[])[0]!.tone).toBe("sarcastic");
  await expect(menu.getByRole("button", { name: /Характер/ })).toContainText("с юмором");
  await menu.getByRole("button", { name: "Назад к меню" }).click();
  await expect(menu.getByRole("heading", { name: "Меню" })).toBeVisible();
});

test("the task scene: a reel take saved to the phone, then three stories, then an idea by voice", async ({ page }) => {
  await signIn(page, async () => {
    await page.request.post(`${API}/dev/content?preset=today`);
  });

  // the reel: «Начать» → the recorder; about two seconds; «Сохранить в «Фото»» downloads in Chromium (no share)
  await expect(page.getByRole("heading", { name: /^Сними ролик «/ })).toBeVisible();
  await page.getByRole("button", { name: "Начать" }).click();
  await expect(page.getByTestId("phone-recorder")).toBeVisible();
  await page.getByRole("button", { name: "Начать запись" }).click();
  await page.waitForTimeout(2000);
  await page.getByRole("button", { name: "Остановить запись" }).click();
  await expect(page.getByText(/^Дубль 1 снят · 0:0\d$/)).toBeVisible();
  const video = page.waitForEvent("download");
  await page.getByRole("button", { name: "Сохранить в «Фото»" }).click();
  await savedVideo(video);
  await page.getByRole("button", { name: "Готово" }).click();
  await expect(page.getByText("Дело сделано")).toBeVisible();

  // the next ready script is a reel again (§3: the owner's order); «другое дело» → three stories of about two
  // seconds, each saved
  await page.getByRole("button", { name: "Ещё дело" }).click();
  await expect(page.getByRole("heading", { name: /^Сними ролик «/ })).toBeVisible();
  await page.getByRole("button", { name: "другое дело" }).click();
  await expect(page.getByRole("heading", { name: "Сними три сторис" })).toBeVisible();
  await page.getByRole("button", { name: "Начать" }).click();
  const shutter = page.getByTestId("story-shutter");
  for (let n = 1; n <= 3; n++) {
    await expect(shutter).toHaveAttribute("data-state", "idle");
    await shutter.click(); // a short press starts, the next press stops
    await page.waitForTimeout(2000);
    await shutter.click();
    await expect(page.getByText(new RegExp(`^Сторис ${n} из 3 готова · 0:0\\d$`))).toBeVisible();
    const story = page.waitForEvent("download");
    await page.getByRole("button", { name: "В «Фото»" }).click();
    await savedVideo(story);
    if (n < 3) await page.getByRole("button", { name: `Сторис ${n + 1} из 3 →` }).click();
  }
  await page.getByRole("button", { name: "Готово" }).click();
  await expect(page.getByText("Дело сделано")).toBeVisible();
  const stories = (await (await page.request.get(`${API}/rest/v1/stories`)).json()) as { status: string }[];
  expect(stories.map((s) => s.status)).toEqual(["shot", "shot", "shot"]);

  // an idea by voice: the mock «hears» it; it goes to the bank without a conversation turn
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("снять утро с малышом")}`);
  await page.getByRole("button", { name: "Ещё дело" }).click();
  await expect(page.getByRole("heading", { name: "Надиктуй идею в копилку" })).toBeVisible();
  await page.getByRole("button", { name: "Начать" }).click();
  await expect(page.getByRole("heading", { name: /^Записала\./ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("idea-row").first()).toContainText("снять утро с малышом");
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("ммм")}`);
  await page.getByRole("button", { name: "Готово" }).click();
  await expect(page.getByText("Дело сделано")).toBeVisible();

  const menu = await openMenu(page);
  await menu.getByTestId("menu-scene-scripts").click();
  await expect(page.getByTestId("ideas-block").getByText("снять утро с малышом")).toBeVisible();
});

test("a place with the rear camera: Efi's marks, «Запомнить», the place in the list", async ({ page }) => {
  await signIn(page);
  const menu = await openMenu(page);
  await menu.getByTestId("menu-scene-locations").click();
  await page.getByRole("button", { name: "Найти новое место" }).click();
  const vf = page.getByTestId("rear-viewfinder");
  // the mock look is the server's own (SERVICES_MODE=mock): a phrase, Efi's name for the place and two marks
  await expect(vf.getByText("Встань у окна слева", { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(vf.getByTestId("rear-pin")).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: "Название места" })).toHaveValue("кухня у окна");
  await page.getByRole("button", { name: "Запомнить" }).click();
  await expect(vf).toHaveCount(0);
  await expect(page.getByTestId("scene-locations").getByText("кухня у окна")).toBeVisible();
});

test("food by photo at lunch: «Запиши обед» → a photo → «Записала в рацион»", async ({ page }) => {
  await signIn(page, async () => {
    await page.request.post(`${API}/dev/ration?preset=profile`);
  });
  // then 13:00 of today in the profile's zone (Asia/Bishkek, UTC+6), the lunch window, and the app opens again
  // (the sign-in code lives a few minutes by the real clock; the session two days)
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bishkek" }).format(new Date());
  await page.clock.setFixedTime(new Date(`${day}T13:00:00+06:00`));
  await page.reload();
  await expect(page.getByRole("button", { name: "Меню" })).toBeVisible({ timeout: 40_000 });
  // the idea and the place come first in the owner's order: «другое дело» until lunch
  const heading = page.getByRole("heading", { level: 1 });
  for (let i = 0; i < 3; i++) {
    await expect(heading).toBeVisible();
    if ((await heading.textContent())?.includes("Запиши обед")) break;
    await page.getByRole("button", { name: "другое дело" }).click();
  }
  await expect(page.getByRole("heading", { name: "Запиши обед" })).toBeVisible();
  await page.getByRole("button", { name: "Начать" }).click();
  await expect(page.getByTestId("rear-viewfinder").getByText("тарелку целиком, сверху")).toBeVisible();
  const shoot = page.getByRole("button", { name: "Сфотографировать" });
  await expect(shoot).toBeEnabled();
  await shoot.click();
  const sheet = page.getByTestId("food-sheet");
  await expect(sheet.getByText("Записала в рацион")).toBeVisible();
  await expect(sheet.getByTestId("food-item")).toHaveCount(2);
  await expect(sheet.getByText(/^осталось \d+ ккал$/)).toBeVisible();
  await sheet.getByRole("button", { name: "Готово" }).click();
  await expect(page.getByText("Дело сделано")).toBeVisible();
});
