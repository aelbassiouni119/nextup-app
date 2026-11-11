import { expect, test } from "vitest";
import { requestCodeSchema } from "@/lib/validation";

test("requestCodeSchema trims and lowercases the email", () => {
  const parsed = requestCodeSchema.parse({ email: "  A@Test.dev " });
  expect(parsed.email).toBe("a@test.dev");
});

test("requestCodeSchema rejects something that is not an email", () => {
  expect(requestCodeSchema.safeParse({ email: "nope" }).success).toBe(false);
});
