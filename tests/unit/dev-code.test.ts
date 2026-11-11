import { afterEach, expect, test, vi } from "vitest";
import { devCodesEnabled } from "@/server/auth/dev-code";

afterEach(() => vi.unstubAllEnvs());

function env(nodeEnv: string, supabaseUrl: string, mailpit: string) {
  vi.stubEnv("NODE_ENV", nodeEnv);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", supabaseUrl);
  vi.stubEnv("MAILPIT_URL", mailpit);
}

test("codes are shown on screen only in local development against local Supabase", () => {
  env("development", "http://127.0.0.1:55321", "http://127.0.0.1:55324");
  expect(devCodesEnabled()).toBe(true);
});

test("never in a production build, even if everything else looks local", () => {
  env("production", "http://127.0.0.1:55321", "http://127.0.0.1:55324");
  expect(devCodesEnabled()).toBe(false);
});

test("never against a hosted Supabase project", () => {
  env("development", "https://abcd.supabase.co", "http://127.0.0.1:55324");
  expect(devCodesEnabled()).toBe(false);
});

test("never without a local inbox, or with an inbox that is not on this machine", () => {
  env("development", "http://127.0.0.1:55321", "");
  expect(devCodesEnabled()).toBe(false);
  env("development", "http://127.0.0.1:55321", "https://mail.example.com");
  expect(devCodesEnabled()).toBe(false);
});
