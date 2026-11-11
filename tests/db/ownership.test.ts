import { beforeEach, expect, test } from "vitest";
import { buildWorld, insertMember, type World } from "./fixtures";
import { admin, expectError, sql } from "./helpers";

let w: World;

beforeEach(async () => {
  w = await buildWorld();
});

async function ownersOf(group: string): Promise<string[]> {
  const { data } = await admin.from("group_members").select("user_id").eq("group_id", group).eq("role", "owner");
  return data!.map((r) => r.user_id);
}

test("the database refuses to leave a group that still has members without an owner", async () => {
  const removeOwner = sql.begin(async (tx) => {
    await tx`delete from public.group_members where group_id = ${w.G1} and user_id = ${w.A.id}`;
  });
  await expect(removeOwner).rejects.toThrow("owner_required");
  expect(await ownersOf(w.G1)).toEqual([w.A.id]);
});

test("an admin trying to demote the owner is told the group needs its owner", async () => {
  await insertMember(w.G1, w.D, "admin");
  await expectError(
    w.D.client.rpc("set_member_role", { p_group: w.G1, p_user: w.A.id, p_role: "member" }),
    "owner_required",
  );
});

test("transferring ownership to someone who is leaving at the same moment never loses the owner", async () => {
  for (let round = 0; round < 12; round++) {
    w = await buildWorld();
    await Promise.all([
      w.A.client.rpc("transfer_ownership", { p_group: w.G1, p_new_owner: w.B.id }),
      w.B.client.rpc("leave_group", { p_group: w.G1 }),
    ]);
    expect(await ownersOf(w.G1), `round ${round}`).toHaveLength(1);
  }
});

test("transferring ownership while an admin removes the new owner never loses the owner", async () => {
  for (let round = 0; round < 12; round++) {
    w = await buildWorld();
    await insertMember(w.G1, w.D, "admin");
    await Promise.all([
      w.A.client.rpc("transfer_ownership", { p_group: w.G1, p_new_owner: w.B.id }),
      w.D.client.rpc("remove_member", { p_group: w.G1, p_user: w.B.id }),
    ]);
    expect(await ownersOf(w.G1), `round ${round}`).toHaveLength(1);
  }
});
