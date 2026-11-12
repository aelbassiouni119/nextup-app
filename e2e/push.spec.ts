import { expect, test } from "@playwright/test";
import { TEST_PUSH_SECRET } from "../playwright.config";
import { admin, createActor, resetData, signInWithCode } from "./helpers";

/**
 * What can be checked about push without a real push service (a headless browser cannot
 * reach one): the settings screen, the service worker, saving settings, and the delivery
 * endpoint's guard. Delivery itself is covered by the database tests with a recording sender.
 */
test.beforeAll(resetData);

test("notification settings: service worker, preferences, and the guarded delivery endpoint", async ({ page }) => {
  test.setTimeout(90_000);
  const user = await createActor("push-user@loop.test", "Paula");
  await user.client.rpc("create_group", { p_name: "Push Crew" });
  await signInWithCode(page, user.email);

  await page.goto("/profile/notifications");
  await expect(page.getByRole("heading", { name: "This device" })).toBeVisible();
  // A headless browser always reports notifications as blocked, whatever is granted. So this
  // checks that the screen says so plainly instead of offering a button that cannot work.
  await expect(page.getByText("Notifications are blocked for this site.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Turn on notifications on this device" })).toHaveCount(0);

  // The service worker itself installs and activates.
  const scriptUrl = await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js");
    return (await navigator.serviceWorker.ready).active?.scriptURL;
  });
  expect(scriptUrl).toContain("/sw.js");

  // Quiet hours and muted groups are saved and come back after a reload.
  await page.getByLabel("From").fill("22:00");
  await page.getByLabel("Until").fill("07:00");
  await page.getByRole("checkbox", { name: /Reminders/ }).uncheck();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("From")).toHaveValue("22:00");
  await expect(page.getByRole("checkbox", { name: /Reminders/ })).not.toBeChecked();
  const { data: prefs } = await admin.from("notification_preferences").select("quiet_start, quiet_end, muted_kinds").eq("user_id", user.id).single();
  expect(prefs!.quiet_start).toBe("22:00:00");
  expect(prefs!.muted_kinds).toContain("event_reminder");
  expect(prefs!.muted_kinds).not.toContain("proposal_submitted");

  // The delivery endpoint is for the scheduler only.
  expect((await page.request.post("/api/v1/jobs/push")).status()).toBe(404);
  expect((await page.request.post("/api/v1/jobs/push", { headers: { "x-job-secret": "wrong" } })).status()).toBe(404);
  const run = await page.request.post("/api/v1/jobs/push", { headers: { "x-job-secret": TEST_PUSH_SECRET } });
  expect(run.status()).toBe(200);
  expect(await run.json()).toMatchObject({ pushed: { sent: 0 }, repaired: 0 });

  // The service worker file is served without signing in, and caches nothing.
  const worker = await page.request.get("/sw.js");
  expect(worker.status()).toBe(200);
  expect(await worker.text()).not.toContain("caches.open");
});
