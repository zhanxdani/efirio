// Stage 1 acceptance (SPEC §15): a phrase from a WAV gives an answer and a scene; «что у меня в руках» with the
// camera on puts a label in the viewfinder; walkie-talkie mode; the voice limit; Esc pauses and turns the camera off.
import { expect, test, type Page } from "@playwright/test";

const API = "http://localhost:54321";

async function signIn(page: Page) {
  page.on("pageerror", (e) => console.log("[pageerror]", e.message));
  await page.request.post(`${API}/dev/reset`);
  // The hand model comes from Google storage: block it, so the label falls back to the corner deterministically
  // (the fake camera shows no hand anyway) and the test never touches the network.
  await page.route(/storage\.googleapis\.com/, (r) => r.abort());
  await page.goto("/");
  await expect(page.getByTestId("stage")).toBeVisible({ timeout: 40_000 });
}

/** Records every state the wave goes through. */
async function watchWave(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __wave: string[] };
    w.__wave = [];
    const el = document.querySelector('[data-testid="voice-wave"]')!;
    w.__wave.push(el.getAttribute("data-state") ?? "");
    new MutationObserver(() => {
      const s = document.querySelector('[data-testid="voice-wave"]')?.getAttribute("data-state") ?? "";
      if (w.__wave[w.__wave.length - 1] !== s) w.__wave.push(s);
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-state"] });
  });
}

const waveStates = (page: Page) => page.evaluate(() => (window as unknown as { __wave: string[] }).__wave);
const turns = async (page: Page) => (await (await page.request.get(`${API}/dev/turns`)).json()) as {
  via: string; seconds: number | null; frameBytes: number; text: string;
}[];

test("spoken «что у меня в руках» with the camera on: answer, label in the viewfinder, voice, back to listening", async ({ page }) => {
  await signIn(page);
  const wave = page.getByTestId("voice-wave");

  await page.getByTestId("camera-button").click();
  await expect(page.getByTestId("viewfinder").locator("video")).toBeVisible();
  await expect(page.getByTestId("camera-indicator")).toBeVisible();

  await watchWave(page);
  await wave.click();
  await expect(wave).toHaveAttribute("data-state", "listening", { timeout: 30_000 });

  // The VAD hears the phrase from the WAV, the turn goes out with the audio and the current frame.
  const log = page.getByRole("log");
  await expect(log.getByText("что у меня в руках").first()).toBeVisible({ timeout: 30_000 });
  await expect(log.getByText(/Пачка чипсов/).first()).toBeVisible();
  const tag = page.getByTestId("object-tag");
  await expect(tag).toHaveText("пачка чипсов");
  await expect(tag).toHaveAttribute("data-anchor", "corner");

  // It speaks, then listens again.
  await expect.poll(async () => (await waveStates(page)).includes("speaking"), { timeout: 20_000 }).toBe(true);
  await expect.poll(async () => (await waveStates(page)).slice(-1)[0], { timeout: 20_000 }).toBe("listening");
  const states = await waveStates(page);
  const iThinking = states.indexOf("thinking");
  expect(iThinking).toBeGreaterThan(0);
  expect(states.indexOf("speaking")).toBeGreaterThan(iThinking);

  const first = (await turns(page)).find((t) => t.via === "voice")!;
  expect(first.seconds).toBeGreaterThan(0.5); // the phrase is ~1.2 s plus VAD padding
  expect(first.seconds).toBeLessThan(6);
  expect(first.frameBytes).toBeGreaterThan(1000);
  expect(first.frameBytes).toBeLessThanOrEqual(150_000);

  // Subtitles show the spoken sentence on the accent plate.
  await expect(page.locator(".subtitle span")).toContainText(/чипс|Хрустим/);

  // Esc pauses: the wave dims and the camera goes off (F-18, F-26).
  await page.keyboard.press("Escape");
  await expect(wave).toHaveAttribute("data-state", "paused");
  await expect(page.getByTestId("camera-indicator")).toHaveCount(0);
});

test("a spoken phrase without the camera opens a scene: «покажи рацион» -> ration", async ({ page }) => {
  await signIn(page);
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("покажи рацион")}`);
  const wave = page.getByTestId("voice-wave");
  await wave.click();
  await expect(page.getByRole("heading", { name: "Рацион", level: 1 })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText("Это не медицинская рекомендация.")).toBeVisible();
  const t = (await turns(page)).find((x) => x.via === "voice")!;
  expect(t.frameBytes).toBe(0); // camera off: no frame is sent
});

test("walkie-talkie mode: the phrase is recorded while the wave is held, without the VAD", async ({ page }) => {
  await signIn(page);
  await page.getByRole("button", { name: /Настройки/ }).first().click();
  const sw = page.getByRole("switch", { name: /^Рация/ });
  await sw.click();
  await expect(sw).toBeChecked();
  await page.request.post(`${API}/dev/transcript?text=${encodeURIComponent("покажи рацион")}`);
  const wave = page.getByTestId("voice-wave");
  await expect(wave).toContainText("держи и говори");

  const box = (await wave.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(wave).toHaveAttribute("data-state", "listening");
  await page.waitForTimeout(2500);
  await page.mouse.up();

  await expect(page.getByRole("heading", { name: "Рацион", level: 1 })).toBeVisible({ timeout: 20_000 });
  const t = (await turns(page)).find((x) => x.via === "voice")!;
  expect(t.seconds).toBeGreaterThan(1.5);
  expect(t.seconds).toBeLessThan(4);
});

test("voice limit used up: the wave shows `limit` and the reason is in the chat (F-57)", async ({ page }) => {
  await signIn(page);
  await page.request.post(`${API}/dev/voice-left?s=0`);
  const wave = page.getByTestId("voice-wave");
  await wave.click();
  await expect(wave).toHaveAttribute("data-state", "limit", { timeout: 40_000 });
  await expect(wave).toContainText("лимит до завтра");
  await expect(page.getByRole("log").getByText(/Лимит голоса на сегодня исчерпан/)).toBeVisible();
});
