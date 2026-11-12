import { expect, test, type Page } from "@playwright/test";
import { act, addMember, admin, createActor, finishedActivity, resetData, runJobsAt, signInWithCode, sql } from "./helpers";

const SHOTS = process.env.E2E_SCREENSHOT_DIR;
const shot = async (page: Page, name: string) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png` });

test.beforeAll(resetData);

test.afterAll(async () => {
  await sql`delete from public.app_clock`;
});

test("extras: ideas become a proposal, the recap plays, the album link opens, data can be downloaded", async ({ browser }) => {
  test.setTimeout(180_000);

  const owner = await createActor("extra-owner@loop.test", "Mona");
  const friends = [await createActor("extra-1@loop.test", "Noah"), await createActor("extra-2@loop.test", "Lena")];
  const everyone = [owner, ...friends];
  const groupId = await owner.client.rpc("create_group", { p_name: "Extras Crew" }).then((r) => r.data as string);
  for (const friend of friends) await addMember(groupId, friend);
  await finishedActivity(groupId, everyone); // go-karting, January 2027

  // The following week: someone new is the organizer and has not proposed yet.
  await runJobsAt("2027-01-11T07:05:00Z");
  const { data: round } = await admin
    .from("weekly_rounds").select("id, organizer_id").eq("group_id", groupId).eq("status", "awaiting_proposal").single();
  const organizer = everyone.find((a) => a.id === round!.organizer_id)!;
  const other = everyone.find((a) => a.id !== organizer.id)!;
  await act(other, "save_idea", { p_group: groupId, p_idea: null, p_fields: { title: "Escape room", location: "Old Town" } });

  // Dark mode throughout, to check that every screen is readable in it.
  const page = await (await browser.newContext({ colorScheme: "dark" })).newPage();
  const problems: string[] = [];
  const watch = (watched: Page) => {
    watched.on("pageerror", (error) => {
      if (!/Load failed|access control checks|__nextjs/.test(error.message)) problems.push(error.message.slice(0, 200));
    });
    watched.on("console", (message) => {
      // "Load failed" is WebKit reporting a request the test itself cut short by navigating away.
      if (message.type() === "error" && !/Failed to load resource|Load failed|access control checks/.test(message.text())) problems.push(message.text().slice(0, 200));
    });
  };
  watch(page);
  await signInWithCode(page, organizer.email);

  // --- Ideas: add one, favourite one, use one for this week ---
  await page.goto(`/g/${groupId}/ideas`);
  await expect(page.getByText("Escape room")).toBeVisible();
  await page.getByRole("button", { name: "Add an idea" }).click();
  await page.getByLabel("What").fill("Pottery class");
  await page.getByRole("button", { name: "Save idea" }).click();
  await expect(page.getByText("Pottery class")).toBeVisible();

  await page.getByRole("button", { name: "Add Escape room to your favorites" }).click();
  await expect(page.getByRole("button", { name: "Remove Escape room from your favorites" })).toBeVisible();
  await shot(page, "50-ideas-dark");

  const card = page.getByRole("listitem").filter({ hasText: "Escape room" });
  await card.getByRole("button", { name: "Use for this week" }).click();
  await expect(page).toHaveURL(new RegExp(`/g/${groupId}/propose`));
  await expect(page.getByLabel("What")).toHaveValue("Escape room");
  await expect(page.getByLabel("Where")).toHaveValue("Old Town");
  // Saving an idea told nobody and started no vote.
  expect((await admin.from("ballots").select("id").eq("group_id", groupId).eq("status", "open")).data).toEqual([]);

  // --- Dark-mode look at the main screens ---
  await page.goto(`/g/${groupId}`);
  await expect(page.getByRole("heading").first()).toBeVisible();
  await shot(page, "51-home-dark");
  await page.goto(`/g/${groupId}/week`);
  await expect(page.getByRole("heading").first()).toBeVisible();
  await shot(page, "52-week-dark");

  // --- Recap: reachable from Memories, steps through to the awards and the share button ---
  await page.goto(`/g/${groupId}/memories`);
  await shot(page, "53-memories-dark");
  await page.getByRole("link", { name: "Your 2027 recap" }).click();
  await expect(page.getByText("A year together")).toBeVisible();
  await shot(page, "54-recap-dark");
  await page.getByRole("button", { name: "Next slide" }).click();
  await expect(page.getByText("You did things")).toBeVisible();
  const next = page.getByRole("button", { name: "Next slide" });
  for (let i = 0; i < 12 && (await next.isEnabled()); i++) await next.click();
  await expect(page.getByText("Hats off")).toBeVisible();
  await expect(page.getByText("Adventure Planner")).toBeVisible();
  await expect(page.getByRole("button", { name: "Share the summary" })).toBeVisible();
  expect(problems, "browser errors up to the recap").toEqual([]);
  await page.keyboard.press("ArrowLeft"); // the arrow keys work too
  await expect(page.getByText("Hats off")).toBeHidden();
  await page.getByRole("link", { name: "Close recap" }).click();
  await expect(page).toHaveURL(new RegExp(`/g/${groupId}/memories$`));

  // A year with nothing finished has no recap.
  await page.goto(`/g/${groupId}/recap/2025`);
  await expect(page.getByText("No recap for 2025")).toBeVisible();

  // --- Data export: one file, with this person's own data ---
  await page.goto("/profile");
  const exported = await page.request.get("/api/v1/account/export");
  expect(exported.status()).toBe(200);
  expect(exported.headers()["content-disposition"]).toContain("next-up-export.json");
  const data = await exported.json();
  expect(data.profile.email).toBe(organizer.email);
  expect(JSON.stringify(data)).not.toContain(other.email);
  await expect(page.getByRole("link", { name: "Download my data" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Delete account" })).toBeVisible();

  // --- Album link: the owner stores it; a bad one is refused; everyone gets the button ---
  const ownerPage = organizer.id === owner.id ? page : await (await browser.newContext({ colorScheme: "dark" })).newPage();
  if (ownerPage !== page) {
    watch(ownerPage);
    await signInWithCode(ownerPage, owner.email);
  }
  await ownerPage.goto(`/g/${groupId}/group/settings`);
  await ownerPage.getByLabel("Album link").fill("https://evil.example/album");
  await ownerPage.getByRole("button", { name: "Save album link" }).click();
  await expect(ownerPage.getByText("Paste the album's iCloud link", { exact: false })).toBeVisible();
  await ownerPage.getByLabel("Album link").fill("https://www.icloud.com/sharedalbum/#B0aGWZuqDGXYZ");
  await ownerPage.getByRole("button", { name: "Save album link" }).click();
  await expect(ownerPage.getByText("Saved.")).toBeVisible();
  await ownerPage.waitForLoadState("networkidle"); // the screen refreshes itself after saving

  await page.goto(`/g/${groupId}/memories/photos`);
  const album = page.getByRole("link", { name: "Open Apple Shared Album" });
  await expect(album).toHaveAttribute("href", "https://www.icloud.com/sharedalbum/#B0aGWZuqDGXYZ");
  await expect(album).toHaveAttribute("rel", "noopener noreferrer");
  expect(problems, "browser errors on any screen").toEqual([]);
});

test("deleting an account: confirmation by email, then the person is gone and signed out", async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = await createActor("del-owner@loop.test", "Olga");
  const leaver = await createActor("del-leaver@loop.test", "Levi");
  const groupId = await owner.client.rpc("create_group", { p_name: "Farewell" }).then((r) => r.data as string);
  await addMember(groupId, leaver);

  const page = await (await browser.newContext()).newPage();
  await signInWithCode(page, leaver.email);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Delete account" }).click();
  const confirm = page.getByRole("button", { name: "Delete my account" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Type your email address to confirm").fill("someone-else@loop.test");
  await expect(confirm).toBeDisabled();
  await page.getByLabel("Type your email address to confirm").fill(leaver.email);
  await confirm.click();
  await expect(page).toHaveURL(/\/sign-in/);

  expect((await admin.from("profiles").select("id").eq("id", leaver.id)).data).toEqual([]);
  expect((await admin.from("group_members").select("user_id").eq("group_id", groupId)).data).toHaveLength(1);
  // The old session no longer opens anything.
  await page.goto(`/g/${groupId}`);
  await expect(page).toHaveURL(/\/sign-in/);
});
