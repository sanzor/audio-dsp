import { defineConfig, devices } from "@playwright/test";

const PORT = 3000;
const baseURL = `http://localhost:${PORT}`;
const authed = { ...devices["Desktop Chrome"], storageState: "./e2e/.auth/user.json" };

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [["html", { open: "never" }]],
  outputDir: "./e2e/.results",

  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },

  // `just e2e-ci` serves the built web image on this port instead of Vite.
  webServer: process.env.E2E_EXTERNAL_STACK ? undefined : {
    command: "pnpm dev",
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },

  projects: [
    {
      name: "setup",
      testMatch: /.*\.setup\.ts/,
    },
    // Fast, read-only checks. Must pass against any environment.
    {
      name: "smoke",
      testMatch: /smoke\/.*\.spec\.ts/,
      use: authed,
      dependencies: ["setup"],
    },
    // Full flows that write data (e2e-* rows); never against a shared environment.
    {
      name: "scenarios",
      testMatch: /scenarios\/.*\.spec\.ts/,
      use: authed,
      dependencies: ["setup"],
    },
    // A tool, not a test: rewrites e2e/screenshots/. Run only via `pnpm screenshots`.
    {
      name: "screenshots",
      testMatch: /tools\/.*\.spec\.ts/,
      use: authed,
      dependencies: ["setup"],
    },
  ],
});
