import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  globalSetup: "./e2e/global-setup.ts",
  use: { baseURL: "http://localhost:3210", trace: "retain-on-failure" },
  projects: [{ name: "iphone", use: { ...devices["iPhone 14"] } }],
  webServer: {
    command: "npm run dev",
    url: "http://localhost:3210/sign-in",
    // Never reuse a server that happens to be on the port: it might belong to another project.
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
