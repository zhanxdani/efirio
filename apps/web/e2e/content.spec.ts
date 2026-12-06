// Stage 3 acceptance in Chromium (SPEC §15): today's three topics with scripts; a script written in the background
// and announced; delivery to Telegram; the teleprompter by voice, arrows and taps, without the model.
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

test("«Что у нас на сегодня?» shows three topics with scripts, written in the background and announced", async ({ page }) => {
  await signIn(page);
  await say(page, "Что у нас на сегодня?");
  await expect(log(page).getByText(/Пишу три темы на сегодня/)).toBeVisible();
  // the job finishes in the background; the assistant says so on its own
  await expect(log(page).getByText("Темы на сегодня готовы, к каждой есть сценарий.")).toBeVisible({ timeout: 20_000 });
  const topics = page.getByTestId("topic");
  await expect(topics).toHaveCount(3);
  for (const color of ["a", "b", "c"]) await expect(page.getByTestId("scene-today").locator(`[data-topic="${color}"]`)).toHaveCount(1);
  await expect(topics.first()).toContainText("сценарий · ≈ 30 с · готов");
  // «План дня»: the shot list and the nav values (memory chips)
  await expect(page.getByTestId("shot-list").getByRole("listitem")).toHaveCount(3);
  await expect(page.getByTestId("nav-value-today")).toHaveText("3 темы");
  await expect(page.getByTestId("nav-value-scripts")).toHaveText("3 готовы");
});

test("«Напиши ещё один про утро» writes a script in the background and reports when it is ready", async ({ page }) => {
  await signIn(page);
  await page.request.post(`${API}/dev/content?preset=today`);
  await say(page, "Напиши ещё один про утро");
  await expect(log(page).getByText(/^Пишу\. Пишу сценарий/)).toBeVisible();
  await expect(page.getByTestId("scene-scripts")).toBeVisible();
  await expect(page.getByTestId("writing")).toBeVisible();
  await expect(log(page).getByText(/Сценарий «Сценарий: .*» готов\./)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("script-row")).toHaveCount(4);
  await expect(page.getByTestId("writing")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "4 сценария готовы" })).toBeVisible();
});

test("«Отправь в Телеграм» delivers today's scripts to the bot as text", async ({ page }) => {
  await signIn(page);
  await page.request.post(`${API}/dev/content?preset=today`);
  await say(page, "Отправь в телеграм");
  await expect(page.getByRole("status")).toContainText("Отправила в Telegram: 3.");
  const sent = (await (await page.request.get(`${API}/dev/telegram`)).json()) as { text: string }[];
  expect(sent).toHaveLength(3);
  for (const m of sent) {
    expect(m.text).toContain("Хук:");
    expect(m.text).toContain("Призыв:");
    expect(m.text).toMatch(/≈ \d+ сек$/);
  }
});

test("the teleprompter follows voice, arrows and taps; in shoot mode the model is not called (F-42, F-43)", async ({ page }) => {
  // on a phone whose browser cannot record video (no MediaRecorder): the teleprompter scene. With recording the phone
  // opens the recorder (pocket.spec.ts), a laptop the studio (studio.spec.ts).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => void Reflect.deleteProperty(window, "MediaRecorder"));
  await signIn(page);
  await page.request.post(`${API}/dev/content?preset=today`);
  const toToday = async () => {
    await page.getByRole("button", { name: "Меню" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /^Сегодня/ }).click();
  };
  await toToday();
  await page.getByTestId("scene-today").getByRole("button", { name: "Начать съёмку" }).click();
  const step = page.getByTestId("shoot-step");
  await expect(step).toHaveText("Шаг 1 из 5 · хук");

  // taps and arrows
  await page.getByRole("button", { name: "Дальше" }).click();
  await expect(step).toHaveText("Шаг 2 из 5 · кадр 1");
  await page.keyboard.press("ArrowLeft");
  await expect(step).toHaveText("Шаг 1 из 5 · хук");

  // voice: the fake microphone plays a phrase; the mock recognizer «hears» «дальше»
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("дальше")}`);
  const bubblesBefore = await log(page).getByRole("listitem").count();
  const wave = page.getByTestId("voice-wave");
  await wave.click();
  await expect(wave).toHaveAttribute("data-state", "shoot", { timeout: 30_000 });
  await expect(wave).toContainText("молчу, идёт съёмка");
  await expect(step).toHaveText("Шаг 2 из 5 · кадр 1", { timeout: 30_000 });
  const turns = (await (await page.request.get(`${API}/dev/turns`)).json()) as { mode?: string; command?: string; frameBytes: number }[];
  const shoot = turns.filter((t) => t.mode === "shoot");
  expect(shoot.length).toBeGreaterThan(0);
  expect(shoot[0]!.command).toBe("next");
  expect(shoot[0]!.frameBytes).toBe(0);
  // no answer, no transcript in the feed: the model was not called
  expect(await log(page).getByRole("listitem").count()).toBe(bubblesBefore);

  // «снято» by voice marks the script shot
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("снято")}`);
  await expect(page.getByTestId("scene-shoot").getByRole("button", { name: "снят", exact: true })).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await toToday();
  await expect(page.getByTestId("scene-today").getByTestId("topic").first()).toContainText("снят");
});
