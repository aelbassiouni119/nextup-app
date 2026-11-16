import { expect, test, type Browser, type Page } from "@playwright/test";
import { act, addMember, admin, createActor, resetData, runJobsAt, setClock, signInWithCode, sql, type Actor } from "./helpers";

const SHOTS = process.env.E2E_SCREENSHOT_DIR;
const browserErrors: string[] = [];

async function newPage(browser: Browser): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  page.on("pageerror", (error) => {
    if (!/Load failed|access control checks|__nextjs/.test(error.message)) browserErrors.push(error.message);
  });
  page.on("console", (message) => {
    if (message.type() === "error" && /hydrat/i.test(message.text())) browserErrors.push(message.text());
  });
  return page;
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

async function round(groupId: string) {
  const { data } = await admin
    .from("weekly_rounds")
    .select("id, organizer_id, original_organizer_id, status")
    .eq("group_id", groupId)
    .order("week_start", { ascending: false })
    .limit(1)
    .single();
  return data!;
}

test.beforeAll(resetData);

test.afterAll(async () => {
  // Back to real time for whatever runs next. (The connection is shared by all test files
  // and is closed when the test process exits.)
  await sql`delete from public.app_clock`;
});

test("ten friends: rotation, volunteer, proposal, vote, absence, attendance, next week, missed deadline", async ({ browser }) => {
  test.setTimeout(180_000);

  // --- Ten friends. The owner uses the browser; the others are added behind the scenes. ---
  await setClock("2026-12-31T12:00:00Z"); // the Thursday before the first week
  const owner = await createActor("olivia@loop.test", "Olivia");
  const friends: Actor[] = [];
  for (let i = 1; i <= 9; i++) friends.push(await createActor(`friend${i}@loop.test`, `Friend ${i}`));
  const everyone = [owner, ...friends];
  const byId = (id: string | null) => everyone.find((a) => a.id === id)!;

  const ownerPage = await newPage(browser);
  await signInWithCode(ownerPage, owner.email);
  await expect(ownerPage).toHaveURL(/\/groups\/new$/);
  await ownerPage.getByLabel("Name").fill("Thursday Club");
  await ownerPage.getByRole("button", { name: "Create group" }).click();
  await expect(ownerPage).toHaveURL(/\/g\/[0-9a-f-]{36}$/);
  const base = new URL(ownerPage.url()).pathname;
  const groupId = base.split("/")[2];
  for (const friend of friends) await addMember(groupId, friend);

  // 1. The owner starts the rotation.
  await ownerPage.reload();
  await ownerPage.getByRole("button", { name: "Start the weekly rotation" }).click();
  await ownerPage.getByRole("alertdialog").getByRole("button", { name: "Start" }).click();
  await expect(ownerPage.getByRole("heading", { name: "The rotation is on" })).toBeVisible();

  // 2. Monday 08:05: an organizer is picked, without anyone opening the app.
  await runJobsAt("2027-01-04T07:05:00Z");
  const first = await round(groupId);
  const original = byId(first.organizer_id);
  await ownerPage.reload();
  const card = ownerPage.getByRole("region", { name: "This week's organizer" });
  await expect(card).toContainText(original.id === owner.id ? "You" : original.name);
  await shot(ownerPage, "10-home-organizer");

  // 3. Another friend volunteers; six of ten say Yes; they take over.
  const volunteer = friends.find((f) => f.id !== original.id)!;
  const volunteerPage = await newPage(browser);
  await signInWithCode(volunteerPage, volunteer.email);
  await volunteerPage.goto(base);
  await volunteerPage.getByRole("button", { name: "Let me organize this week" }).click();
  await volunteerPage.getByRole("alertdialog").getByRole("button", { name: "Ask the group" }).click();
  await expect(volunteerPage.getByText("The group is voting on your request")).toBeVisible();

  const { data: request } = await admin.from("volunteer_requests").select("ballot_id").eq("round_id", first.id).single();
  const yesVoters = friends.filter((f) => f.id !== volunteer.id).slice(0, 4);
  for (const voter of [volunteer, ...yesVoters]) await act(voter, "cast_vote", { p_ballot: request!.ballot_id, p_choice: true });

  await ownerPage.goto(`${base}/week`);
  await expect(ownerPage.getByText("5 of 6 Yes needed")).toBeVisible();
  await shot(ownerPage, "11-week-volunteer-vote");
  await ownerPage.getByRole("button", { name: "Yes", exact: true }).click();
  // The sixth Yes decides it: the request disappears and the week has a new organizer.
  await expect(ownerPage.getByText(`${volunteer.name} organizes`)).toBeVisible();
  await ownerPage.goto(base);
  await expect(card).toContainText(volunteer.name);
  await expect(card).toContainText(`taking over from ${original.name}`);
  expect((await round(groupId)).organizer_id).toBe(volunteer.id);

  // 4. The volunteer proposes go-karting; six vote Yes; it is approved.
  await volunteerPage.goto(`${base}/propose`);
  await volunteerPage.getByLabel("What").fill("Go-karting");
  await volunteerPage.getByLabel("Date").fill("2027-01-16");
  await volunteerPage.getByLabel("Starts").fill("19:00");
  await volunteerPage.getByLabel("Where").fill("Kartbahn, Hardstrasse 1, Zürich");
  await volunteerPage.getByRole("button", { name: "More details" }).click();
  await volunteerPage.getByLabel("Booking or event link (optional)").fill("https://example.com/booking");
  await volunteerPage.getByLabel("Cost per person").fill("35");
  await volunteerPage.getByLabel("Currency").selectOption("EUR");
  await shot(volunteerPage, "12-propose");
  await volunteerPage.getByRole("button", { name: "Submit for voting" }).click();
  await volunteerPage.getByRole("alertdialog").getByRole("button", { name: "Submit" }).click();
  await expect(volunteerPage).toHaveURL(/\/week$/);
  await expect(volunteerPage.getByRole("heading", { name: "Go-karting" })).toBeVisible();

  const { data: proposal } = await admin.from("activity_proposals").select("ballot_id").eq("round_id", first.id).eq("status", "voting").single();
  for (const voter of [volunteer, ...yesVoters]) await act(voter, "cast_vote", { p_ballot: proposal!.ballot_id, p_choice: true });

  await ownerPage.goto(`${base}/week`);
  await expect(ownerPage.getByText("€35.00")).toBeVisible();
  await expect(ownerPage.getByRole("link", { name: "example.com" })).toHaveAttribute("href", "https://example.com/booking");
  await shot(ownerPage, "13-week-proposal-vote");
  await ownerPage.getByRole("button", { name: "Yes, I'm in favor" }).click();
  await expect(ownerPage.getByRole("link", { name: "Open the event" })).toBeVisible();
  await ownerPage.goto(base);
  await expect(ownerPage.getByText("Activity approved")).toBeVisible();
  await expect(ownerPage.getByText("10 expected")).toBeVisible();
  await shot(ownerPage, "14-home-approved");

  const { data: event } = await admin.from("events").select("id").eq("round_id", first.id).single();
  const eventUrl = `${base}/events/${event!.id}`;

  // 5. Everyone was told. The bell shows a count; opening the list clears it.
  await expect(ownerPage.getByTestId("unread-count")).toBeVisible();
  const markedRead = ownerPage.waitForResponse((r) => r.url().includes("mark_notifications_read"));
  await ownerPage.getByRole("link", { name: /Notifications/ }).click();
  await expect(ownerPage.getByText("Go-karting is on")).toBeVisible();
  await markedRead;
  await shot(ownerPage, "15-notifications");
  await ownerPage.goto(base);
  await expect(ownerPage.getByTestId("unread-count")).toHaveCount(0);
  const { count } = await admin.from("notifications").select("id", { count: "exact", head: true }).eq("kind", "proposal_approved");
  expect(count).toBe(10);

  // 6. One friend can't make it and asks the group; five of the other nine excuse them.
  const absentee = friends.find((f) => f.id !== volunteer.id && f.id !== original.id)!;
  const absenteePage = await newPage(browser);
  await signInWithCode(absenteePage, absentee.email);
  await absenteePage.goto(eventUrl);
  await absenteePage.getByRole("button", { name: "I can't make it" }).click();
  await absenteePage.getByLabel("Reason").fill("My sister's wedding");
  await absenteePage.getByRole("button", { name: "Ask the group" }).click();
  await expect(absenteePage.getByRole("heading", { name: "You asked to skip" })).toBeVisible();

  const { data: absence } = await admin.from("absence_requests").select("ballot_id").eq("event_id", event!.id).single();
  for (const voter of everyone.filter((a) => a.id !== absentee.id).slice(0, 5)) {
    await act(voter, "cast_vote", { p_ballot: absence!.ballot_id, p_choice: true });
  }
  await absenteePage.reload();
  await expect(absenteePage.getByText("You're excused from this one.")).toBeVisible();
  await ownerPage.goto(eventUrl);
  await expect(ownerPage.getByRole("heading", { name: "Excused · 1" })).toBeVisible();
  await shot(ownerPage, "16-event");

  // 7. The calendar shows it, and it can be added to the phone's calendar.
  await ownerPage.goto(`${base}/calendar?m=2027-01`);
  await expect(ownerPage.getByRole("link", { name: /Go-karting/ })).toBeVisible();
  await shot(ownerPage, "17-calendar");
  const ics = await ownerPage.request.get(`/api/v1/events/${event!.id}/ics`);
  expect(ics.status()).toBe(200);
  expect(ics.headers()["content-type"]).toContain("text/calendar");
  const calendarFile = await ics.text();
  expect(calendarFile.startsWith("BEGIN:VCALENDAR")).toBe(true);
  expect(calendarFile).toContain("SUMMARY:Go-karting");
  expect(calendarFile).toContain("DTSTART:20270116T180000Z"); // 19:00 in Zurich
  const stranger = await newPage(browser);
  expect((await stranger.request.get(`/api/v1/events/${event!.id}/ics`)).status()).toBe(401);

  // 9. The following Monday: someone else is picked. The replaced organizer kept their turn.
  await runJobsAt("2027-01-11T07:05:00Z");
  const second = await round(groupId);
  const next = byId(second.organizer_id);
  expect(next.id).not.toBe(volunteer.id);
  await ownerPage.goto(base);
  await expect(card).toContainText(next.id === owner.id ? "You" : next.name);
  await ownerPage.goto(`${base}/rotation`);
  await expect(ownerPage.getByRole("heading", { name: "Still to come this round" })).toBeVisible();
  if (next.id !== original.id) {
    const stillToCome = ownerPage.locator("section", { hasText: "Still to come this round" });
    await expect(stillToCome.getByText(original.name, { exact: true })).toBeVisible();
  }
  await shot(ownerPage, "18-rotation");

  // 10. They do nothing. Tuesday 20:05: the week opens, the miss is on record, their vote is paused.
  await runJobsAt("2027-01-12T19:05:00Z");
  await ownerPage.goto(base);
  await expect(ownerPage.getByRole("heading", { name: "This week is open" })).toBeVisible();
  await expect(card).toContainText("Nobody yet");
  await ownerPage.goto(`${base}/group/stats`);
  await expect(ownerPage.getByText("Voting paused until")).toHaveCount(1);
  const { data: suspended } = await admin.from("member_suspensions").select("user_id").eq("group_id", groupId);
  expect(suspended!.map((s) => s.user_id)).toEqual([next.id]);

  // 8. Event day. The organizer marks who came and closes the event.
  await runJobsAt("2027-01-16T18:05:00Z");
  await volunteerPage.goto(eventUrl);
  const came = everyone.filter((a) => a.id !== absentee.id).slice(0, 6);
  for (const person of came) {
    await volunteerPage.getByRole("group", { name: `Attendance for ${person.name}` }).getByRole("button", { name: "Came" }).click();
  }
  await expect(
    volunteerPage.getByRole("group", { name: `Attendance for ${came[5].name}` }).getByRole("button", { name: "Came" }),
  ).toHaveAttribute("aria-pressed", "true");
  await shot(volunteerPage, "19-attendance");
  await volunteerPage.getByRole("button", { name: "Close event" }).click();
  await volunteerPage.getByRole("alertdialog").getByRole("button", { name: "Close event" }).click();
  await expect(volunteerPage.getByRole("heading", { name: "Who came" })).toBeVisible();

  const { data: stats } = await owner.client.rpc("group_member_stats", { p_group: groupId });
  const row = (id: string) => (stats as { user_id: string; organized: number; attended: number; excused: number; missed: number; proposals_missed: number }[]).find((s) => s.user_id === id)!;
  expect(row(volunteer.id).organized).toBe(1);
  expect(row(absentee.id).excused).toBe(1);
  expect(row(next.id).proposals_missed).toBe(1);
  expect((stats as { attended: number }[]).reduce((sum, s) => sum + s.attended, 0)).toBe(6);
  expect((stats as { missed: number }[]).reduce((sum, s) => sum + s.missed, 0)).toBe(3);
  await ownerPage.goto(`${base}/group/stats`);
  await expect(ownerPage.getByRole("heading", { name: "Stats" })).toBeVisible();
  await shot(ownerPage, "20-stats");

  expect(browserErrors).toEqual([]);
});
