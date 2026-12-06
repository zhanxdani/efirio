// Stage 4 in Chromium (SPEC §15, F-44, F-49): competitors by voice and by hand, the first run in the background,
// the research scene (counter, bars by topic, a tap shows the reel with a link, three topics), the nav value.
import { expect, test, type Page } from "@playwright/test";

const API = "http://localhost:54321";

async function signIn(page: Page) {
  page.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await page.request.post(`${API}/dev/reset`);
  await page.route(/storage\.googleapis\.com/, (r) => r.abort());
  await page.goto("/");
  await expect(page.getByTestId("stage")).toBeVisible({ timeout: 40_000 });
}

async function say(page: Page, text: string) {
  const input = page.getByPlaceholder("Можно написать");
  await input.fill(text);
  await input.press("Enter");
}

const log = (page: Page) => page.getByRole("log");

test("«Добавь @…» three times, «Запусти разбор»: the run goes in the background and ends with three topics", async ({ page }) => {
  await signIn(page);
  for (const a of ["aidana.vlog", "baktygul.cook", "dana_kz"]) {
    await say(page, `Добавь @${a}`);
    await expect(log(page).getByText(`Добавила @${a}. Запустить первый разбор?`)).toBeVisible();
  }
  const scene = page.getByTestId("scene-research");
  await expect(scene).toBeVisible();
  await say(page, "Запусти разбор");
  await expect(log(page).getByText("Разбор пошёл, это займёт несколько минут.")).toBeVisible();
  await expect(page.getByTestId("research-running")).toBeVisible();
  // the poll reads the finished run (every 10 s)
  await expect(page.getByTestId("research-topic")).toHaveCount(3, { timeout: 25_000 });
  await expect(page.getByTestId("research-chart").locator("i")).toHaveCount(30);
  await expect(page.getByTestId("research-count")).toHaveText("30");
  await expect(page.getByRole("status").filter({ hasText: "Разбор готов" })).toBeVisible();
  await expect(page.getByTestId("nav-value-research")).toHaveText("30 роликов");
  // the research topics become today's topics
  await page.getByRole("navigation", { name: "Сцены" }).getByRole("button", { name: /^Сегодня/ }).click();
  await expect(page.getByTestId("topic").first()).toContainText("Утро за 30 секунд");
});

test("the research scene: strong reels by topic, a tap shows the account and a link, an accessible list", async ({ page }) => {
  await signIn(page);
  await page.request.post(`${API}/dev/research?preset=done`);
  await say(page, "Что залетает у конкурентов?");
  await expect(log(page).getByText("Разобрала 30 роликов. Залетают три темы, сценарии готовы.")).toBeVisible();
  const chart = page.getByTestId("research-chart");
  await expect(chart.locator("i")).toHaveCount(30);
  for (const c of ["a", "b", "c"]) await expect(chart.locator(`[data-topic="${c}"]`)).not.toHaveCount(0);
  await chart.locator('[data-topic="a"]').first().click();
  const detail = page.getByTestId("bar-detail");
  await expect(detail).toContainText("Сильный ролик, тема «Утро за 30 секунд».");
  await expect(detail.getByRole("link", { name: "Открыть оригинал" })).toHaveAttribute("href", /^https:\/\/www\.instagram\.com\/reel\//);
  await expect(page.getByTestId("scene-research").locator("img, video")).toHaveCount(0); // no previews (F-49)
  await page.getByTestId("strong-list").locator("summary").click();
  await expect(page.getByTestId("strong-list").getByRole("link")).toHaveCount(6);
});

test("competitors by hand (F-44): a bad name is refused, a link is accepted, a cross removes", async ({ page }) => {
  await signIn(page);
  await page.request.post(`${API}/dev/research?preset=empty`);
  await say(page, "Покажи конкурентов");
  const scene = page.getByTestId("scene-research");
  await expect(scene.getByText(/Добавь до десяти конкурентов/)).toBeVisible();
  const input = scene.getByPlaceholder("@username");
  await input.fill("не аккаунт");
  await scene.getByRole("button", { name: "Добавить" }).click();
  await expect(scene.getByRole("alert")).toHaveText(/не похоже на имя в Instagram/);
  await input.fill("https://www.instagram.com/Dana_KZ/");
  await scene.getByRole("button", { name: "Добавить" }).click();
  await expect(scene.getByText("@dana_kz")).toBeVisible();
  await expect(scene.getByRole("button", { name: "Запустить первый разбор" })).toBeEnabled();
  await input.fill("@dana_kz");
  await scene.getByRole("button", { name: "Добавить" }).click();
  await expect(scene.getByRole("alert")).toHaveText("Этот аккаунт уже в списке.");
  // the same list in the settings
  await page.getByRole("navigation", { name: "Сцены" }).getByRole("button", { name: /^Настройки/ }).click();
  // the settings page keeps each list under its row (pocket Efi §16): open «Конкуренты»
  await page.getByRole("region", { name: "Настройки" }).getByRole("button", { name: /^Конкуренты/ }).click();
  const list = page.getByTestId("competitors");
  await expect(list.getByText("@dana_kz")).toBeVisible();
  await list.getByRole("button", { name: "Убрать @dana_kz" }).click();
  await expect(list.getByText("@dana_kz")).toHaveCount(0);
});
