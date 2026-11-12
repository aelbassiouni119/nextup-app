import { expect, test } from "@playwright/test";
import { act, addMember, admin, approvedActivity, createActor, resetData, setClock, signInWithCode, sql } from "./helpers";

test.beforeAll(resetData);

test.afterAll(async () => {
  await sql`delete from public.app_clock`;
});

test("check-in: the organizer shows a code, a member types it, both screens confirm; codes are single-use", async ({ browser }) => {
  test.setTimeout(120_000);
  const SHOTS = process.env.E2E_SCREENSHOT_DIR;

  const owner = await createActor("chk-owner@loop.test", "Carla");
  const friends = [await createActor("chk-1@loop.test", "Dario"), await createActor("chk-2@loop.test", "Elif"), await createActor("chk-3@loop.test", "Fabio")];
  const everyone = [owner, ...friends];
  const groupId = await owner.client.rpc("create_group", { p_name: "Check-in Crew" }).then((r) => r.data as string);
  for (const friend of friends) await addMember(groupId, friend);
  const { eventId, organizer } = await approvedActivity(groupId, everyone);
  // Two plain members: not the organizer and not the owner (who may also run check-in).
  const [scanner, latecomer] = friends.filter((a) => a.id !== organizer.id);
  const eventUrl = `/g/${groupId}/events/${eventId}`;

  await setClock("2027-01-09T17:40:00Z"); // twenty minutes before it starts

  // The organizer starts check-in and gets a QR code with six digits under it.
  const organizerPage = await (await browser.newContext()).newPage();
  await signInWithCode(organizerPage, organizer.email);
  await organizerPage.goto(eventUrl);
  await organizerPage.getByRole("button", { name: "Start check-in" }).click();
  await expect(organizerPage).toHaveURL(new RegExp(`${eventUrl}/checkin$`));
  await expect(organizerPage.getByRole("img", { name: "Check-in QR code" })).toBeVisible();
  const code = (await organizerPage.getByTestId("checkin-code").textContent())!.trim();
  expect(code).toMatch(/^\d{6}$/);
  await expect(organizerPage.getByRole("heading", { name: /Checked in · 0 of 4/ })).toBeVisible();
  await expect(organizerPage.getByText("can't prove you're in the room")).toBeVisible();
  if (SHOTS) await organizerPage.screenshot({ path: `${SHOTS}/40-checkin-board.png` });

  // A member types the code on their own phone and is told they are in.
  const memberPage = await (await browser.newContext()).newPage();
  await signInWithCode(memberPage, scanner.email);
  await memberPage.goto(eventUrl);
  await expect(memberPage.getByRole("heading", { name: "Check-in is open" })).toBeVisible();
  await memberPage.getByLabel("Or type the six digits").fill(code);
  await memberPage.getByRole("button", { name: "Check in" }).click();
  await expect(memberPage.getByText("You're checked in")).toBeVisible();
  if (SHOTS) await memberPage.screenshot({ path: `${SHOTS}/41-checked-in.png` });

  // The organizer's screen shows them within a few seconds, and has moved on to a new code.
  await expect(organizerPage.getByRole("heading", { name: /Checked in · 1 of 4/ })).toBeVisible({ timeout: 10_000 });
  await expect(organizerPage.getByTestId("checkin-code")).not.toHaveText(code, { timeout: 10_000 });

  // The used code does not work for anyone else.
  const reuse = await latecomer.client.rpc("redeem_checkin", { p_code: `${eventId}:${code}` });
  expect(reuse.data).toMatchObject({ result: "refused", reason: "checkin_used" });

  // Only the organizer's screen can get codes: a member asking the same endpoint is refused.
  const { data: liveSession } = await admin.from("checkin_sessions").select("id").eq("event_id", eventId).is("ended_at", null).single();
  const asMember = await memberPage.request.post("/api/v1/checkin/challenge", { data: { sessionId: liveSession!.id } });
  expect(asMember.status()).toBe(403);
  expect(await asMember.text()).not.toContain("token");

  // Scanning the QR with the phone's camera leads to a page that checks in on a button press.
  const cameraPage = await (await browser.newContext()).newPage();
  await signInWithCode(cameraPage, latecomer.email);
  const [fresh] = await act<{ token: string }[]>(organizer, "issue_checkin_challenge", { p_session: liveSession!.id });
  await cameraPage.goto(`/checkin/${fresh.token}`);
  const { data: beforePress } = await admin.from("event_attendees").select("status").eq("event_id", eventId).eq("user_id", latecomer.id).single();
  expect(beforePress!.status).toBe("expected"); // opening the link alone does nothing
  await cameraPage.getByRole("button", { name: "Check in" }).click();
  await expect(cameraPage.getByText("You're checked in")).toBeVisible();
  await expect(organizerPage.getByRole("heading", { name: /Checked in · 2 of 4/ })).toBeVisible({ timeout: 10_000 });

  // Ending check-in stops every code.
  const lastCode = (await organizerPage.getByTestId("checkin-code").textContent())!.trim();
  await organizerPage.getByRole("button", { name: "End check-in" }).click();
  await expect(organizerPage).toHaveURL(new RegExp(`${eventUrl}$`));
  const afterEnd = await everyone.find((a) => a.id !== organizer.id && a.id !== scanner.id && a.id !== latecomer.id)!.client.rpc("redeem_checkin", {
    p_code: `${eventId}:${lastCode}`,
  });
  expect(afterEnd.data).toMatchObject({ result: "refused", reason: "checkin_closed" });

  // Closing the event: whoever did not check in counts as missed, because attendance was taken.
  await setClock("2027-01-09T18:05:00Z");
  await organizerPage.reload();
  await organizerPage.getByRole("button", { name: "Close event" }).click();
  await organizerPage.getByRole("alertdialog").getByRole("button", { name: "Close event" }).click();
  await expect(organizerPage.getByRole("heading", { name: "Who came" })).toBeVisible();
  const { data: final } = await admin.from("event_attendees").select("user_id, status, method").eq("event_id", eventId);
  expect(final!.find((a) => a.user_id === scanner.id)).toMatchObject({ status: "attended", method: "qr" });
  expect(final!.filter((a) => a.status === "not_verified")).toEqual([]);
  expect(final!.some((a) => a.status === "missed")).toBe(true);

  // The member's own history shows it.
  await memberPage.goto(`/g/${groupId}/group/attendance`);
  await expect(memberPage.getByText("Came")).toBeVisible();
});
