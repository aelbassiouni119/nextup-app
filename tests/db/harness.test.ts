import { expect, test } from "vitest";
import { createUser, resetDb } from "./helpers";

test("createUser returns a signed-in client", async () => {
  await resetDb();
  const user = await createUser("a@test.dev");
  const { data } = await user.client.auth.getUser();
  expect(data.user?.id).toBe(user.id);
});
