import { expect, test } from "vitest";
import { isForeignOrigin } from "@/lib/same-origin";

test("reads are never blocked", () => {
  expect(isForeignOrigin("GET", "https://evil.example", "nextup.example")).toBe(false);
  expect(isForeignOrigin("HEAD", "https://evil.example", "nextup.example")).toBe(false);
});

test("a change sent from the app's own pages passes", () => {
  expect(isForeignOrigin("POST", "https://nextup.example", "nextup.example")).toBe(false);
  expect(isForeignOrigin("DELETE", "http://10.18.100.75:3210", "10.18.100.75:3210")).toBe(false);
});

test("a change sent from another site is blocked", () => {
  expect(isForeignOrigin("POST", "https://evil.example", "nextup.example")).toBe(true);
  expect(isForeignOrigin("POST", "https://nextup.example.evil.example", "nextup.example")).toBe(true);
  expect(isForeignOrigin("PATCH", "http://nextup.example:8080", "nextup.example")).toBe(true);
  expect(isForeignOrigin("POST", "null", "nextup.example")).toBe(true);
});

test("a change with no Origin at all (the database scheduler, command-line tools) passes", () => {
  expect(isForeignOrigin("POST", null, "nextup.example")).toBe(false);
});

test("an unreadable Origin is blocked", () => {
  expect(isForeignOrigin("POST", "not a url", "nextup.example")).toBe(true);
});
