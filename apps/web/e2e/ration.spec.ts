// Stage 2 acceptance (SPEC §15): «Сколько можно чипсов?» shows the recount and «Можно N»; the profile, food and weight by
// hand; an alarming reply switches to neutral logging. Backend: the mock API with the server's own ration.ts.
import { expect, test, type Page } from "@playwright/test";

const API = "http://localhost:54321";

async function signIn(page: Page, preset: "chips" | "empty") {
  page.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await page.request.post(`${API}/dev/reset`);
  await page.request.post(`${API}/dev/ration?preset=${preset}`);
  await page.goto("/");
  await expect(page.getByTestId("stage")).toBeVisible({ timeout: 40_000 });
}

async function say(page: Page, text: string) {
  const input = page.getByPlaceholder("Можно написать");
  await input.fill(text);
  await input.press("Enter");
}

test("«Сколько можно чипсов?»: the recount by icons and «Можно 2 штуки» (SPEC §15 stage 2)", async ({ page }) => {
  await signIn(page, "chips");
  // the memory chip of the laptop layout: the value of «Рацион» in «План дня» (§11.2, F-32)
  await expect(page.getByTestId("nav-value-ration")).toHaveText(/осталось 25 ккал/);

  await say(page, "Сколько можно чипсов?");
  const scene = page.getByTestId("ration-scene");
  await expect(scene).toBeVisible();
  await expect(scene.getByLabel("Можно 2 штуки")).toBeVisible();
  await expect(scene.getByText("2 штуки", { exact: true })).toBeVisible();
  const icons = page.getByTestId("unit-grid").locator("i");
  await expect(icons).toHaveCount(12);
  await expect(page.getByTestId("unit-grid").locator('i[data-yes="true"]')).toHaveCount(2);
  await expect(page.getByTestId("fact-line")).toHaveText(/осталось 25 ккал из 1\s?\d{3}/);
  await expect(scene.getByText("Курица с рисом")).toBeVisible();
  await expect(scene.getByText("Это не медицинская рекомендация.")).toBeVisible();
  // the short phrase came first, then the answer
  const log = page.getByRole("log");
  await expect(log.getByText(/Сейчас посчитаю\..*Можно 2/)).toBeVisible();

  // «В кадре» hides the numbers (F-14)
  await page.getByRole("button", { name: "В кадре" }).click();
  await expect(page.getByTestId("fact-line")).toHaveText("осталось ••• ккал из •••");
  await expect(page.getByTestId("nav-value-ration")).toHaveText("осталось ••• ккал");
});

test("by hand: fill the profile, add food, correct it, log the weight — every number from the server", async ({ page }) => {
  await signIn(page, "empty");
  await page.getByRole("navigation").getByRole("button", { name: /Рацион/ }).click();
  await expect(page.getByText("Заполни профиль рациона.")).toBeVisible();
  await page.getByRole("button", { name: "Заполнить профиль" }).click();

  const form = page.getByTestId("nutrition-form");
  await form.getByRole("radio", { name: "женский" }).click();
  await form.getByLabel("Год рождения").fill("1996");
  await form.getByLabel("Рост, см").fill("165");
  await form.getByLabel("Вес, кг").fill("70");
  await form.getByLabel("Активность").selectOption("light");
  await form.getByRole("button", { name: "Сохранить" }).click();

  // 1420.25 × 1.375 = 1953 kcal (SPEC §10.1)
  await expect(page.getByTestId("fact-line")).toHaveText(/осталось 1\s?953 ккал из 1\s?953/);
  await expect(page.getByTestId("nav-value-ration")).toHaveText(/осталось 1\s?953 ккал/);

  await page.getByRole("button", { name: "Добавить еду" }).click();
  const food = page.getByTestId("food-form");
  await food.getByLabel("Что съедено").fill("Овсянка");
  await food.getByLabel("Ккал").fill("320");
  await food.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByTestId("fact-line")).toHaveText(/осталось 1\s?633 ккал/);

  // «поправить» an entry
  await page.getByRole("button", { name: "Поправить Овсянка" }).click();
  await page.getByTestId("food-form").getByLabel("Ккал").fill("400");
  await page.getByTestId("food-form").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByTestId("fact-line")).toHaveText(/осталось 1\s?553 ккал/);

  // delete it
  await page.getByRole("button", { name: "Поправить Овсянка" }).click();
  await page.getByTestId("food-form").getByRole("button", { name: "Удалить" }).click();
  await expect(page.getByText("Записей за сегодня нет.")).toBeVisible();
  await expect(page.getByTestId("fact-line")).toHaveText(/осталось 1\s?953 ккал/);

  // weight: the norm follows (68.4 kg -> 1931 kcal)
  await page.getByRole("button", { name: "Записать вес" }).click();
  await page.getByTestId("weight-form").getByLabel("Вес, кг").fill("68,4");
  await page.getByTestId("weight-form").getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("68,4 кг")).toBeVisible();
  await expect(page.getByTestId("fact-line")).toHaveText(/из 1\s?931/);
});

test("§10.3: an alarming reply switches to neutral logging; the settings bring coaching back", async ({ page }) => {
  await signIn(page, "chips");
  await say(page, "у меня булимия, сколько можно чипсов?");
  await expect(page.getByRole("log").getByText(/врачом/)).toBeVisible();
  await page.getByRole("navigation").getByRole("button", { name: /Рацион/ }).click();
  await expect(page.getByTestId("neutral-note")).toBeVisible();
  await expect(page.getByTestId("fact-line")).toHaveCount(0);
  await expect(page.getByTestId("nav-value-ration")).toHaveText("учёт");

  await page.getByRole("navigation").getByRole("button", { name: /Настройки/ }).click();
  const sw = page.getByTestId("coaching-switch");
  await expect(sw).not.toBeChecked();
  await sw.click();
  await expect(sw).toBeChecked();
  await expect(page.getByTestId("nav-value-ration")).toHaveText(/осталось 25 ккал/);
});
