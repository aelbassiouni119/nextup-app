import { defineConfig, devices } from "@playwright/test";

/**
 * The browser tests start their own dev server on port 3211, building into `.next-e2e`.
 * They never use port 3210 (your `npm run dev`) or any server that is already running.
 */
const PORT = 3211;
const ORIGIN = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  use: { baseURL: ORIGIN, trace: "retain-on-failure" },
  projects: [
    { name: "iphone", use: { ...devices["iPhone 14"] }, testIgnore: "**/vault.spec.ts" },
    // Passkeys need a simulated authenticator, which only Chromium offers to tests.
    { name: "passkeys", use: { ...devices["Pixel 7"] }, testMatch: "**/vault.spec.ts" },
  ],
  webServer: {
    command: `npx next dev --port ${PORT}`,
    url: `${ORIGIN}/sign-in`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { NEXT_DIST_DIR: ".next-e2e", NEXT_PUBLIC_APP_URL: ORIGIN },
  },
});
