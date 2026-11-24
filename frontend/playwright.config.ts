import { defineConfig } from "@playwright/test";

const PORT = 5179;

/**
 * End-to-end browser tests (`npm run test:e2e`). They drive the real editor in
 * Chrome against the Vite dev server: the read-only debug hook they inspect
 * (`services/canvas/devHooks.ts`) exists only in development builds.
 *
 * Specs are named `*.e2e.ts` so Vitest (`npm test`) never picks them up.
 * Uses the installed Chrome by default (no browser download); set
 * `PW_CHANNEL=chromium` to use Playwright's bundled Chromium instead.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  // Real mouse gestures with timing-sensitive steps: one browser at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 300_000,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}/`,
    channel: process.env.PW_CHANNEL || "chrome",
    headless: true,
  },
  webServer: {
    command: `npm run dev -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
