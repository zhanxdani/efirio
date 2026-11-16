// Live check on real hardware (SPEC §15 stage 1, not part of `pnpm e2e`): the deployed site, the Mac's own
// microphone, speakers and camera. Costs money (Scribe, Haiku, Flash): only on the owner's request.
//   pnpm --filter web exec playwright test -c playwright.live.config.ts
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e-live",
  timeout: 15 * 60_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.LIVE_URL ?? "https://lefiria.vercel.app",
    headless: false,
    permissions: ["microphone", "camera"],
    viewport: { width: 1280, height: 820 },
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
  },
});
