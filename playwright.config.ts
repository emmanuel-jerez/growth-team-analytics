import { defineConfig, devices } from "@playwright/test";

const port = Number.parseInt(process.env["PLAYWRIGHT_PORT"] ?? "4173", 10);
const baseURL = `http://127.0.0.1:${port}`;
const isCI = Boolean(process.env["CI"]);
const databaseURL =
  process.env["PLAYWRIGHT_DATABASE_URL"] ??
  process.env["DATABASE_URL"] ??
  "postgresql://playwright:playwright@127.0.0.1:5432/playwright";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "retain-on-failure",
  },
  webServer: {
    // The preflight runs only when Playwright could not reuse an existing
    // healthy server; it fails fast, naming the process squatting on the
    // port, instead of the opaque strict-port abort / webServer timeout.
    command: `node scripts/e2e-port-preflight.mjs ${port} && pnpm dev --host 127.0.0.1 --port ${port} --strictPort`,
    env: {
      DATABASE_URL: databaseURL,
    },
    url: `${baseURL}/robots.txt`,
    reuseExistingServer: !isCI,
    timeout: 120_000,
  },
  projects: [
    {
      // Cold-Vite warmup (tests/e2e/warmup.setup.ts): drives the spec routes
      // until a full pass shows no optimize/manifest churn, so first runs on
      // a cold dev server are as trustworthy as warm ones.
      name: "warmup",
      testMatch: /warmup\.setup\.ts/,
      use: { ...devices["Desktop Chrome"], channel: "chromium" },
    },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], channel: "chromium" },
      dependencies: ["warmup"],
    },
  ],
});
