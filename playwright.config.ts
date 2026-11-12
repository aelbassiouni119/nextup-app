import { defineConfig, devices } from "@playwright/test";
import { generateVAPIDKeys } from "web-push";

/**
 * The browser tests start their own dev server on port 3211, building into `.next-e2e`.
 * They never use port 3210 (your `npm run dev`) or any server that is already running.
 */
const PORT = 3211;
// Throwaway push keys for the test server, so the push endpoints are switched on.
const vapid = generateVAPIDKeys();
export const TEST_PUSH_SECRET = "e2e-push-secret-not-used-anywhere-else";
const ORIGIN = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  // The dev server compiles each screen the first time it is opened, which can take longer
  // than the default five seconds on a busy machine.
  expect: { timeout: 15_000 },
  use: { baseURL: ORIGIN, trace: "retain-on-failure" },
  projects: [
    { name: "iphone", use: { ...devices["iPhone 14"] }, testIgnore: ["**/vault.spec.ts", "**/push.spec.ts"] },
    // Passkeys need a simulated authenticator and push needs a service worker with
    // notification permission; only Chromium offers both to tests.
    { name: "chromium", use: { ...devices["Pixel 7"] }, testMatch: ["**/vault.spec.ts", "**/push.spec.ts"] },
  ],
  webServer: {
    command: `npx next dev --port ${PORT}`,
    url: `${ORIGIN}/sign-in`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NEXT_DIST_DIR: ".next-e2e",
      NEXT_PUBLIC_APP_URL: ORIGIN,
      NEXT_PUBLIC_VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: "mailto:e2e@nextup.test",
      PUSH_WEBHOOK_SECRET: TEST_PUSH_SECRET,
    },
  },
});
