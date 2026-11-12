import sharp from "sharp";
import { beforeEach, expect, test } from "vitest";
import { setHidden, storePhoto } from "@/server/media/store";
import { deleteAccount } from "@/server/account/delete";
import { exportAccount } from "@/server/account/export";
import { insertGroup, insertMember } from "./fixtures";
import { admin, createUser, sql, type TestUser } from "./helpers";
import { attendees, eventRow, loopWithEvent, propose, requestAbsence, roundRow, runJobsAt, monday, currentRound, userById, type EventRow, type Loop } from "./loop";
import { clearBuckets, insertAsset } from "./media-helpers";

let g: Loop & { organizer: TestUser; others: TestUser[]; event: EventRow };
let member: TestUser;

beforeEach(async () => {
  await clearBuckets();
  g = await loopWithEvent(5);
  member = g.others.find((u) => u.id !== g.users[0].id)!;
});

test("the export holds a person's own data from all their groups, and nothing written by others", async () => {
  const second = await insertGroup("Second Group", g.users[0]);
  await insertMember(second, member, "member");
  await requestAbsence(member, g.event.id, "My own reason");
  const stranger = g.others.find((u) => u.id !== member.id && u.id !== g.users[0].id)!;
  await requestAbsence(stranger, g.event.id, "Someone else's private reason");
  await member.client.rpc("save_idea", { p_group: second, p_idea: null, p_fields: { title: "My idea" } });
  await stranger.client.rpc("save_idea", { p_group: g.group, p_idea: null, p_fields: { title: "Their idea" } });
  await insertAsset(g.group, member, { caption: "Mine" });
  await insertAsset(g.group, member, { hidden: true, caption: "Hidden one" });
  await insertAsset(g.group, stranger, { caption: "Theirs" });

  const data = await exportAccount(member.id);
  const text = JSON.stringify(data);

  expect(data.profile!.email).toBe(member.email);
  expect(data.groups.map((x) => x.name).sort()).toEqual(["Loop Group", "Second Group"]);
  expect(data.absence_requests.map((r) => r.reason)).toEqual(["My own reason"]);
  expect(data.ideas.map((i) => i.title)).toEqual(["My idea"]);
  expect(data.photos.uploaded.map((p) => p.caption)).toEqual(["Mine"]);
  expect(data.photos.hidden_count).toBe(1);
  expect(data.attendance).toHaveLength(1);

  expect(text).not.toContain("Someone else's private reason");
  expect(text).not.toContain("Their idea");
  expect(text).not.toContain("Theirs");
  expect(text).not.toContain("Hidden one"); // hidden photos appear only as a number
  for (const other of g.users.filter((u) => u.id !== member.id)) expect(text).not.toContain(other.email);
  expect(text).not.toContain("public_key");
});

test("an owner with other members cannot delete their account until they hand the group over", async () => {
  await expect(deleteAccount(g.users[0].id)).rejects.toThrow("owner_required");
  expect((await admin.from("group_members").select("user_id").eq("group_id", g.group)).data).toHaveLength(5);
  expect((await admin.auth.admin.getUserById(g.users[0].id)).data.user).not.toBeNull();
});

test("deleting a member's account takes them out of everything, like leaving, and they can no longer sign in", async () => {
  const absence = await requestAbsence(member, g.event.id);
  const photo = await insertAsset(g.group, member, { caption: "Stays" });

  await deleteAccount(member.id);

  expect((await admin.from("group_members").select("user_id").eq("group_id", g.group)).data).toHaveLength(4);
  expect(await attendees(g.event.id)).not.toHaveProperty(member.id);
  expect((await admin.from("ballots").select("status").eq("id", absence.ballot).single()).data!.status).toBe("cancelled");
  expect((await admin.from("profiles").select("id").eq("id", member.id)).data).toEqual([]);
  expect((await admin.rpc("auth_user_state", { p_email: member.email })).data).toBe("none");
  // Their photos stay in the group, without a name on them.
  const { data } = await admin.from("media_assets").select("uploader_id, caption").eq("id", photo.id).single();
  expect(data).toEqual({ uploader_id: null, caption: "Stays" });
  expect((await eventRow(g.event.id)).status).toBe("upcoming");
});

test("deleting the account of this week's organizer opens their week for someone else", async () => {
  await runJobsAt(monday(1, 8, 5));
  const round = await currentRound(g.group);
  let organizer = userById(g, round.organizer_id);
  if (organizer.id === g.users[0].id) {
    // An owner must hand the group over first; do that, then delete.
    await organizer.client.rpc("transfer_ownership", { p_group: g.group, p_new_owner: g.users.find((u) => u.id !== organizer.id)!.id });
  }
  organizer = userById(g, round.organizer_id);
  await propose(organizer, round.id);
  await deleteAccount(organizer.id);
  const after = await roundRow(round.id);
  expect([after.status, after.organizer_id]).toEqual(["abandoned", null]);
  expect(await sql`select 1 from public.member_suspensions`).toHaveLength(0);
});

test("a group whose only member deletes their account disappears with them", async () => {
  const loner = await createUser("loner@test.dev");
  const solo = await insertGroup("Solo", loner);
  await deleteAccount(loner.id);
  expect((await admin.from("groups").select("id").eq("id", solo)).data).toEqual([]);
});

test("clients cannot call the account-removal helper", async () => {
  expect((await member.client.rpc("remove_from_all_groups", { p_user: member.id })).error).not.toBeNull();
});

// --- Review hardening ----------------------------------------------------------------------

test("a deleted solo group leaves no photo files behind, hidden ones included", async () => {
  const loner = await createUser("loner-photos@test.dev");
  const solo = await insertGroup("Solo", loner);
  const bytes = await sharp({ create: { width: 300, height: 200, channels: 3, background: "#789" } }).jpeg().toBuffer();
  await storePhoto({ groupId: solo, userId: loner.id, bytes });
  const hidden = await storePhoto({ groupId: solo, userId: loner.id, bytes });
  await setHidden(hidden, true);
  expect((await admin.storage.from("media").list(solo)).data).toHaveLength(1);
  expect((await admin.storage.from("vault").list(solo)).data).toHaveLength(1);

  await deleteAccount(loner.id);

  expect((await admin.storage.from("media").list(solo)).data).toEqual([]);
  expect((await admin.storage.from("vault").list(solo)).data).toEqual([]);
});

test("the export is complete even with more rows than one page", async () => {
  await sql`
    insert into public.notifications (user_id, group_id, kind, title, body, link, dedupe_key)
    select ${member.id}, ${g.group}, 'vote_reminder', 't', 'b', '/', 'bulk-' || n from generate_series(1, 1100) n`;
  const data = await exportAccount(member.id);
  expect(data.notifications.filter((n) => n.kind === "vote_reminder")).toHaveLength(1100);
});
