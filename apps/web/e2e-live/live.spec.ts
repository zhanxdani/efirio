// Stage 1 live checks (SPEC §15): «помощник не слышит сам себя: за 10 ответов подряд нет ложных срабатываний»
// and «метка у руки». The Mac speaks each phrase through its speakers (`say -v Milena`); the app hears it through
// the built-in microphone, answers through the same speakers, and must not take its own voice for a new phrase.
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

const PHRASES = [
  "Привет, ты меня слышишь?",
  "Как у тебя дела?",
  "Что ты умеешь?",
  "Скажи что-нибудь короткое",
  "Ты умеешь монтировать ролики?",
  "Какой сегодня день недели?",
  "Спасибо за помощь",
  "Давай немного поговорим",
  "Расскажи, чем займёмся",
  "Хорошо, до связи",
];

const say = (text: string) => execFileSync("say", ["-v", "Milena", text]);

async function signIn(page: Page) {
  await page.goto("/");
  const stage = page.getByTestId("stage");
  if (await stage.isVisible().catch(() => false)) return;
  const code = await page.locator(".t-display.tnum").first().textContent({ timeout: 30_000 });
  const link = await page.locator('a[href^="https://t.me/"]').first().getAttribute("href");
  console.log(`LOGIN: открой ${link} и выбери код ${code?.trim()}`);
  await expect(stage).toBeVisible({ timeout: 5 * 60_000 });
}

const waveState = (page: Page) => page.getByTestId("voice-wave").getAttribute("data-state");

/** Every spoken turn the app sends, with what the server heard (the feed keeps only 50 bubbles, so count here). */
interface Heard {
  at: number;
  transcript: string;
  answer: string;
}
const heard: Heard[] = [];
const t0 = Date.now();
const secs = () => ((Date.now() - t0) / 1000).toFixed(1);

function watchTurns(page: Page) {
  page.on("response", async (res) => {
    if (!res.url().includes("/functions/v1/voice-turn") || res.request().method() !== "POST") return;
    if (!(res.request().headers()["content-type"] ?? "").includes("multipart")) return;
    const body = await res.text().catch(() => "");
    const ev = body.split("\n\n").map((b) => ({ type: /^event: (.*)$/m.exec(b)?.[1], data: /^data: (.*)$/m.exec(b)?.[1] }));
    const tr = ev.find((e) => e.type === "transcript");
    const says = ev.filter((e) => e.type === "say").map((e) => (JSON.parse(e.data ?? "{}") as { text?: string }).text ?? "");
    const err = ev.find((e) => e.type === "error");
    const h = { at: Date.now(), transcript: tr ? (JSON.parse(tr.data ?? "{}") as { text: string }).text : `(${err?.data ?? "no transcript"})`, answer: says.join(" ") };
    heard.push(h);
    console.log(`HEARD @${secs()}s: «${h.transcript}» -> ${h.answer.slice(0, 90)}`);
  });
}

/** Waits until the answer has been spoken and the microphone listens again. */
async function waitAnswered(page: Page, before: number) {
  await expect.poll(() => heard.length, { timeout: 40_000 }).toBeGreaterThan(before);
  await expect.poll(async () => (await page.evaluate(() => (window as unknown as { __wave: string[] }).__wave)).includes("speaking"), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => waveState(page), { timeout: 60_000 }).toBe("listening");
}

async function watchWave(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __wave: string[] };
    w.__wave = [];
    new MutationObserver(() => {
      const s = document.querySelector('[data-testid="voice-wave"]')?.getAttribute("data-state") ?? "";
      if (w.__wave[w.__wave.length - 1] !== s) w.__wave.push(s);
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-state"] });
  });
}

test("live: 10 answers through the speakers without false triggers, then the label at the hand", async ({ page }) => {
  watchTurns(page);
  await signIn(page);
  await watchWave(page);
  const wave = page.getByTestId("voice-wave");
  await wave.click();
  await expect(wave).toHaveAttribute("data-state", "listening", { timeout: 60_000 });
  const start = heard.length;

  for (const phrase of PHRASES) {
    await page.evaluate(() => ((window as unknown as { __wave: string[] }).__wave = []));
    const before = heard.length;
    console.log(`SAY @${secs()}s: «${phrase}»`);
    say(phrase);
    await waitAnswered(page, before);
    // Quiet room for 2 s after the answer: if our own voice had been heard, one more turn would go out now.
    await page.waitForTimeout(2000);
  }

  const extra = heard.length - start - PHRASES.length;
  console.log(`RESULT: phrases ${PHRASES.length}, spoken turns sent ${heard.length - start}, false triggers ${extra}`);
  expect.soft(extra).toBe(0);
  await page.keyboard.press("Escape");
  await expect(wave).toHaveAttribute("data-state", "paused");

  // The label at the hand. Nothing is saved: no screenshot (the picture would show the owner).
  await page.getByTestId("camera-button").click();
  await expect(page.getByTestId("viewfinder").locator("video")).toBeVisible();
  console.log("HAND: держи предмет в руке перед камерой; через 10 секунд Mac спросит «Что у меня в руках?»");
  await page.waitForTimeout(10_000);
  await wave.click();
  await expect(wave).toHaveAttribute("data-state", "listening", { timeout: 60_000 });
  say("Что у меня в руках?");
  const tag = page.getByTestId("object-tag");
  await expect(tag).toBeVisible({ timeout: 40_000 });
  // The hand model loads lazily once the label appears; give it a few frames.
  await expect.poll(() => tag.getAttribute("data-anchor"), { timeout: 15_000 }).toBe("hand");
  console.log(`HAND RESULT: label «${await tag.innerText()}», anchor ${await tag.getAttribute("data-anchor")}`);
  await page.keyboard.press("Escape");
});
