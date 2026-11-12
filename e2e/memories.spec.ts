import { expect, test, type Page } from "@playwright/test";
import { addMember, admin, createActor, finishedActivity, jpeg, resetData, signInWithCode, sql } from "./helpers";

const SHOTS = process.env.E2E_SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

test.beforeAll(resetData);

test.afterAll(async () => {
  // Back to real time for whatever runs next. (The connection is shared by all test files
  // and is closed when the test process exits.)
  await sql`delete from public.app_clock`;
});

test("photos: upload to an activity, see them in the timeline and gallery, hidden gallery shows nothing while locked", async ({ browser }) => {
  test.setTimeout(120_000);
  const browserErrors: string[] = [];

  const owner = await createActor("mem-owner@loop.test", "Mona");
  const friends = [await createActor("mem-1@loop.test", "Noah"), await createActor("mem-2@loop.test", "Lena")];
  const outsider = await createActor("mem-out@loop.test", "Otto");
  const groupId = await owner.client.rpc("create_group", { p_name: "Memory Lane" }).then((r) => r.data as string);
  for (const friend of friends) await addMember(groupId, friend);
  const { eventId } = await finishedActivity(groupId, [owner, ...friends]);

  const page = await (await browser.newContext()).newPage();
  page.on("pageerror", (error) => {
    if (!/Load failed|access control checks|__nextjs/.test(error.message)) browserErrors.push(error.message);
  });
  page.on("console", (message) => {
    if (message.type() === "error" && /hydrat/i.test(message.text())) browserErrors.push(message.text());
  });
  await signInWithCode(page, owner.email);
  const base = `/g/${groupId}/memories`;

  // The finished activity is in the timeline, with no photos yet.
  await page.goto(base);
  await expect(page.getByRole("heading", { name: "Go-karting" })).toBeVisible();
  await expect(page.getByText("3 came · 0 photos")).toBeVisible();

  // Upload two photos on the activity's memory page.
  await page.getByRole("link", { name: /Go-karting/ }).click();
  await expect(page).toHaveURL(new RegExp(`${base}/${eventId}$`));
  await page.getByLabel("Choose photos to add").setInputFiles([
    { name: "one.jpg", mimeType: "image/jpeg", buffer: await jpeg("#2a9d8f") },
    { name: "two.jpg", mimeType: "image/jpeg", buffer: await jpeg("#e76f51") },
  ]);
  await expect(page.getByText("Added")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: /^Open photo/ })).toHaveCount(2);
  await shot(page, "30-memory-page");

  // A file that is not a photo is refused with a clear message and can be retried.
  await page.getByLabel("Choose photos to add").setInputFiles({ name: "fake.jpg", mimeType: "image/jpeg", buffer: Buffer.from("<html>nope</html>") });
  await expect(page.getByText("That file isn't a photo we can use.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Open photo/ })).toHaveCount(2);

  // The viewer opens full screen and shows who added the photo.
  await page.getByRole("button", { name: /^Open photo/ }).first().click();
  await expect(page.getByRole("button", { name: "Download" })).toBeVisible();
  await expect(page.getByText(/^Mona ·/).first()).toBeVisible();
  await shot(page, "31-viewer");
  await page.getByRole("button", { name: "Close" }).click();

  // Timeline card and "All photos" both count them.
  await page.goto(base);
  await expect(page.getByText("3 came · 2 photos")).toBeVisible();
  await shot(page, "32-timeline");
  await page.goto(`${base}/photos`);
  await expect(page.getByText("2 photos in Memory Lane")).toBeVisible();

  // The files themselves: a member can get a link, someone outside the group cannot.
  const { data: rows } = await admin.from("media_assets").select("path_thumb, bucket").eq("group_id", groupId);
  expect(rows).toHaveLength(2);
  expect(rows!.every((r) => r.bucket === "media")).toBe(true);
  expect((await friends[0].client.storage.from("media").createSignedUrl(rows![0].path_thumb, 60)).error).toBeNull();
  expect((await outsider.client.storage.from("media").createSignedUrl(rows![0].path_thumb, 60)).error).not.toBeNull();
  const upload = await page.request.post("/api/v1/media", {
    multipart: { groupId: "00000000-0000-4000-8000-000000000000", file: { name: "x.jpg", mimeType: "image/jpeg", buffer: await jpeg("#000000") } },
  });
  expect(upload.status()).toBe(403);

  // A 12 MB upload sent as-is (as a browser that cannot shrink it would) gets through.
  const sharp = (await import("sharp")).default;
  const noise = Buffer.alloc(2600 * 2000 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) % 256;
  const big = await sharp(noise, { raw: { width: 2600, height: 2000, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
  expect(big.length).toBeGreaterThan(11 * 1024 * 1024);
  const bigUpload = await page.request.post("/api/v1/media", {
    multipart: { groupId, file: { name: "big.png", mimeType: "image/png", buffer: big } },
    timeout: 60_000,
  });
  expect(bigUpload.status()).toBe(201);

  // Hidden gallery, never set up on this device: a padlock, and nothing about its contents.
  await page.goto(`${base}/hidden`);
  await expect(page.getByRole("heading", { name: "Set up this device" })).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
  await expect(page.getByText(/\d+ photos?/)).toHaveCount(0);
  await shot(page, "33-hidden-locked");

  expect(browserErrors).toEqual([]);
});
