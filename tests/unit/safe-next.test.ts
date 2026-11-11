import { expect, test } from "vitest";
import { safeNext } from "@/lib/safe-next";

test("keeps a same-origin path", () => {
  expect(safeNext("/invite/abc?x=1")).toBe("/invite/abc?x=1");
});

test("falls back to / for anything that could leave the site", () => {
  for (const value of [undefined, null, "", "https://evil.example", "//evil.example", "/\\evil.example", "invite/abc", "/a\nb"]) {
    expect(safeNext(value), String(value)).toBe("/");
  }
});
