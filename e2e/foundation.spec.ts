import { randomUUID } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import sharp from "sharp";
import { resetData } from "./helpers";
import { latestCode, latestLink, mailCount } from "./mailpit";

const OWNER = "owner@test.dev";
const FRIEND = "friend@test.dev";
const STRANGER = "stranger@test.dev";
const SHOTS = process.env.E2E_SCREENSHOT_DIR;

/** Browser-side errors (failed hydration, uncaught exceptions) seen on any page of the run. */
const browserErrors: string[] = [];

async function newPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on("pageerror", (error) => {
    // WebKit reports a request cancelled by the next navigation as "Load failed"; that is not a bug.
    if (!/Load failed|access control checks|__nextjs/.test(error.message)) browserErrors.push(error.message);
  });
  page.on("console", (message) => {
    if (message.type() === "error" && /hydrat/i.test(message.text())) browserErrors.push(message.text());
  });
  return page;
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
}

async function requestCode(page: Page, email: string): Promise<Date> {
  const since = new Date(Date.now() - 1000);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send code" }).click();
  await expect(page.getByText("Check your inbox")).toBeVisible();
  return since;
}

async function signIn(page: Page, email: string) {
  const since = await requestCode(page, email);
  await page.getByLabel("Code").fill(await latestCode(email, since));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

async function createInviteLink(page: Page, groupUrl: string): Promise<string> {
  await page.goto(`${groupUrl}/group/invites`);
  await page.getByRole("button", { name: "Create invite link" }).click();
  const link = await page.getByTestId("invite-link").textContent();
  return new URL(link!).pathname;
}

test.beforeAll(resetData);

test("owner creates a group, invites a friend, manages roles and revokes a link", async ({ browser }) => {
  // 1. The bootstrap owner signs in with an emailed code.
  const owner = await newPage(browser);
  await owner.goto("/");
  await expect(owner).toHaveURL(/\/sign-in$/);
  await shot(owner, "01-sign-in");
  await signIn(owner, OWNER);
  await expect(owner).toHaveURL(/\/groups\/new$/);
  await shot(owner, "02-create-group");

  // 2. They create a group and land on its home screen.
  await owner.getByLabel("Name").fill("Go-Kart Crew");
  await owner.getByRole("button", { name: "Create group" }).click();
  await expect(owner).toHaveURL(/\/g\/[0-9a-f-]{36}$/);
  await expect(owner.getByRole("heading", { name: "The weekly rotation hasn't started" })).toBeVisible();
  const groupUrl = new URL(owner.url()).pathname;
  await shot(owner, "03-home");

  // 3. They create an invitation link.
  await owner.getByRole("link", { name: "Invite friends" }).click();
  await expect(owner).toHaveURL(/\/group\/invites$/);
  const invitePath = await createInviteLink(owner, groupUrl);
  await shot(owner, "04-invites");

  // 4. A friend opens the link, signs in for the first time and joins.
  const friend = await newPage(browser);
  await friend.goto(invitePath);
  await expect(friend.getByRole("heading", { name: "Go-Kart Crew" })).toBeVisible();
  await shot(friend, "05-invite");
  await friend.getByRole("link", { name: "Sign in to join" }).click();
  await signIn(friend, FRIEND);
  await friend.getByRole("button", { name: "Join Go-Kart Crew" }).click();
  await expect(friend).toHaveURL(new RegExp(`${groupUrl}$`));
  await expect(friend.getByRole("heading", { name: "Go-Kart Crew" })).toBeVisible();

  // The single-use link is now spent; opening it again says so.
  await friend.goto(invitePath);
  await expect(friend.getByText("This invitation has already been used")).toBeVisible();

  // 5. The owner sees both members and makes the friend an admin.
  await owner.goto(`${groupUrl}/group/members`);
  await expect(owner.getByText("friend", { exact: true })).toBeVisible();
  await expect(owner.getByText("(you)")).toBeVisible();
  await owner.getByRole("button", { name: "Actions for friend" }).click();
  await owner.getByRole("menuitem", { name: "Make admin" }).click();
  await owner.getByRole("button", { name: "Make admin" }).click();
  await expect(owner.getByText("admin", { exact: true })).toBeVisible();
  await shot(owner, "06-members");

  // The new admin can now open the invitations screen.
  await friend.goto(`${groupUrl}/group/invites`);
  await expect(friend.getByRole("heading", { name: "Invitations", exact: true })).toBeVisible();

  // Signing in with the emailed link (instead of the typed code) works on the device that
  // opens it, and returns the person to the invitation they came from.
  const linkInvite = await createInviteLink(owner, groupUrl);
  const viaLink = await newPage(browser);
  await viaLink.goto(linkInvite);
  await viaLink.getByRole("link", { name: "Sign in to join" }).click();
  const linkSince = await requestCode(viaLink, "link@test.dev");
  await viaLink.goto(await latestLink("link@test.dev", linkSince));
  await viaLink.getByRole("button", { name: "Continue" }).click();
  await expect(viaLink).toHaveURL(new RegExp(`${linkInvite}$`));
  await viaLink.getByRole("button", { name: "Join Go-Kart Crew" }).click();
  await expect(viaLink).toHaveURL(new RegExp(`${groupUrl}$`));

  // The link is single-use: opening it again does not sign anyone in.
  const replay = await newPage(browser);
  await replay.goto(await latestLink("link@test.dev", linkSince));
  await replay.getByRole("button", { name: "Continue" }).click();
  await expect(replay.getByText("That link has expired or was already used")).toBeVisible();

  // 6. A stranger sees the same "check your inbox" screen but is sent nothing.
  const stranger = await newPage(browser);
  await stranger.goto("/sign-in");
  await requestCode(stranger, STRANGER);
  await stranger.waitForTimeout(1500);
  expect(await mailCount(STRANGER)).toBe(0);

  // 7. The owner revokes a fresh link; it stops working.
  const secondInvite = await createInviteLink(owner, groupUrl);
  await owner.reload();
  await owner.getByRole("button", { name: "Revoke" }).click();
  await owner.getByRole("alertdialog").getByRole("button", { name: "Revoke" }).click();
  await expect(owner.getByText("revoked", { exact: true })).toBeVisible();

  const visitor = await newPage(browser);
  await visitor.goto(secondInvite);
  await expect(visitor.getByText("This invitation was revoked.")).toBeVisible();
  await expect(visitor.getByRole("link", { name: "Sign in to join" })).toHaveCount(0);

  // 8. A group id the friend does not belong to looks like it does not exist.
  await friend.goto(`/g/${randomUUID()}`);
  await expect(friend.getByRole("heading", { name: "Nothing here" })).toBeVisible();

  // The profile screen works and signing out returns to sign-in.
  await friend.goto("/profile");
  const photo = await sharp({ create: { width: 800, height: 600, channels: 3, background: "#2a9d8f" } })
    .jpeg()
    .toBuffer();
  await friend.getByLabel("Choose a profile photo").setInputFiles({
    name: "me.jpg",
    mimeType: "image/jpeg",
    buffer: photo,
  });
  await expect(friend.getByRole("button", { name: "Change photo" })).toBeVisible();

  // A file that only pretends to be an image is refused with a clear message.
  await friend.getByLabel("Choose a profile photo").setInputFiles({
    name: "fake.png",
    mimeType: "image/png",
    buffer: Buffer.from("this is not an image"),
  });
  await expect(friend.getByText("Use a JPEG, PNG or WebP image.")).toBeVisible();

  // The owner, who shares the group, now sees the friend's photo in the member list.
  await owner.goto(`${groupUrl}/group/members`);
  await expect(owner.locator('img[src*="/storage/v1/object/sign/avatars/"]')).toHaveCount(1);

  await friend.getByLabel("Name").fill("Frieda");
  await friend.getByRole("button", { name: "Save profile" }).click();
  await expect(friend.getByText("Saved.")).toBeVisible();
  await shot(friend, "07-profile");
  await friend.getByRole("button", { name: "Sign out" }).click();
  await expect(friend).toHaveURL(/\/sign-in$/);
  await friend.goto(groupUrl);
  await expect(friend).toHaveURL(/\/sign-in\?next=/);

  expect(browserErrors).toEqual([]);
});
