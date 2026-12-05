// e2e in Chromium with a fake microphone and camera (SPEC §6, §15 stage 1): the microphone plays
// e2e/fixtures/phrase.wav («Что у меня в руках?», said by the macOS Milena voice, with silence around it) in a
// loop; the camera is Chromium's built-in test pattern. The backend is the mock API (SERVICES_MODE=mock: no
// keys, no money).
import { defineConfig, devices } from "@playwright/test";
import { fileURLToPath } from "node:url";

const phrase = fileURLToPath(new URL("./e2e/fixtures/phrase.wav", import.meta.url));

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:5173",
    permissions: ["microphone", "camera"],
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 860 },
        launchOptions: {
          // a Chromium other than Playwright's own (a container with a preinstalled browser): E2E_CHROMIUM=/path
          ...(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {}),
          args: [
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            `--use-file-for-fake-audio-capture=${phrase}`,
            "--autoplay-policy=no-user-gesture-required",
          ],
        },
      },
    },
  ],
  webServer: [
    {
      command: "node ../../scripts/dev-mock-api.mjs",
      port: 54321,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: "pnpm exec vite --port 5173 --strictPort",
      port: 5173,
      reuseExistingServer: !process.env.CI,
      env: { VITE_SUPABASE_URL: "http://localhost:54321", VITE_SUPABASE_ANON_KEY: "mock-anon-key", VITE_BOT_USERNAME: "lefiriabot" },
    },
  ],
});
