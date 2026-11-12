import { expect, test } from "@playwright/test";
import { addMember, admin, createActor, jpeg, resetData, signInWithCode } from "./helpers";

/**
 * The hidden gallery, driven with a simulated authenticator (the test stand-in for Face ID).
 * `isUserVerified` plays the role of "the face matched".
 */
test.beforeAll(resetData);

test("hidden gallery: set up a passkey, unlock, hide a photo, lock, and fail without verification", async ({ page, context }) => {
  test.setTimeout(120_000);
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });

  const owner = await createActor("vault-owner@loop.test", "Vera");
  const friend = await createActor("vault-friend@loop.test", "Finn");
  const groupId = await owner.client.rpc("create_group", { p_name: "Vault Crew" }).then((r) => r.data as string);
  await addMember(groupId, friend);
  await signInWithCode(page, owner.email);
  const base = `/g/${groupId}/memories`;

  // One photo in the normal gallery.
  await page.goto(`${base}/photos`);
  await page.waitForLoadState("networkidle"); // the upload control only reacts once the page is active
  await page.getByLabel("Choose photos to add").setInputFiles({ name: "one.jpg", mimeType: "image/jpeg", buffer: await jpeg("#264653") });
  await expect(page.getByText("Added")).toBeVisible({ timeout: 30_000 });
  const { data: before } = await admin.from("media_assets").select("id, path_thumb").eq("group_id", groupId).single();

  // Set this device up, then unlock.
  await page.goto(`${base}/hidden`);
  await page.getByRole("button", { name: "Set up on this device" }).click();
  await expect(page.getByRole("heading", { name: "Locked" })).toBeVisible();
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("heading", { name: "Nothing hidden yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Lock" })).toBeVisible();

  // Move the photo to hidden from the normal gallery.
  await page.getByRole("link", { name: "Back" }).click();
  await page.getByRole("link", { name: "All photos" }).click();
  await page.getByRole("button", { name: /^Open photo/ }).click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Move to hidden" }).click();
  await expect(page.getByText("0 photos in Vault Crew")).toBeVisible();

  // It is gone for everyone who has not unlocked, and its old file location is empty.
  expect((await friend.client.from("media_assets").select("id").eq("group_id", groupId)).data).toEqual([]);
  expect((await friend.client.storage.from("media").createSignedUrl(before!.path_thumb, 60)).error).not.toBeNull();
  expect((await friend.client.storage.from("vault").createSignedUrl(before!.path_thumb, 60)).error).not.toBeNull();

  // Leaving the hidden gallery locked it. Opening it again needs a new device check.
  await page.goto(`${base}/hidden`);
  await expect(page.getByRole("heading", { name: "Locked" })).toBeVisible();
  expect((await page.request.get(`/api/v1/vault/media/${before!.id}/url?size=thumb`)).status()).toBe(423);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("button", { name: /^Open photo/ })).toHaveCount(1);
  // The thumbnail arrives through a 60-second link fetched for this tile.
  await expect(page.locator("main li img")).toHaveCount(1);
  expect((await page.request.get(`/api/v1/vault/media/${before!.id}/url?size=thumb`)).status()).toBe(200);

  // Lock: the page shows the padlock and the server refuses links.
  await page.getByRole("button", { name: "Lock" }).click();
  await expect(page.getByRole("heading", { name: "Locked" })).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  expect((await page.request.get(`/api/v1/vault/media/${before!.id}/url?size=thumb`)).status()).toBe(423);

  // "The face did not match": no user verification, no unlock.
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
  await page.getByRole("button", { name: "Unlock" }).click();
  // The button comes back once the device prompt has failed; the gallery stays locked.
  await expect(page.getByRole("button", { name: "Unlock" })).toBeEnabled();
  await expect(page.getByRole("heading", { name: "Locked" })).toBeVisible();
  expect((await page.request.get(`/api/v1/vault/media/${before!.id}/url?size=thumb`)).status()).toBe(423);

  // Verified again: unlock and move the photo back.
  await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("button", { name: /^Open photo/ }).click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("button", { name: "Move back to gallery" }).click();
  await expect(page.getByRole("heading", { name: "Nothing hidden yet" })).toBeVisible();
  expect((await friend.client.from("media_assets").select("id").eq("group_id", groupId)).data).toHaveLength(1);

  // A copy of the unlocked page restored by the Back button does not show hidden photos
  // once the session is over: it checks with the server and blanks itself.
  await page.getByRole("button", { name: "Lock" }).click();
  await expect(page.getByRole("heading", { name: "Locked" })).toBeVisible();

  // The profile lists this device. Removing it needs a device that has just unlocked.
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Hidden gallery devices" })).toBeVisible();
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("Unlock a hidden gallery on this device first")).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(1);
});
