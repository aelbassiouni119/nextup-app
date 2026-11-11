import { admin, createUser, resetDb, type TestUser } from "./helpers";

export type Role = "owner" | "admin" | "member";

/** Inserts a group directly, bypassing the app's functions. For fixtures only. */
export async function insertGroup(name: string, owner: TestUser): Promise<string> {
  const { data, error } = await admin
    .from("groups")
    .insert({ name, created_by: owner.id })
    .select("id")
    .single();
  if (error) throw error;
  await insertMember(data.id, owner, "owner");
  return data.id;
}

export async function insertMember(groupId: string, user: TestUser, role: Role): Promise<void> {
  const { error } = await admin
    .from("group_members")
    .insert({ group_id: groupId, user_id: user.id, role });
  if (error) throw error;
}

export type World = { A: TestUser; B: TestUser; C: TestUser; D: TestUser; G1: string; G2: string };

/**
 * A owns G1 and B is a member of it. C owns G2. D belongs to nothing.
 */
export async function buildWorld(): Promise<World> {
  await resetDb();
  const [A, B, C, D] = await Promise.all(
    ["a@test.dev", "b@test.dev", "c@test.dev", "d@test.dev"].map(createUser),
  );
  const G1 = await insertGroup("Group One", A);
  await insertMember(G1, B, "member");
  const G2 = await insertGroup("Group Two", C);
  return { A, B, C, D, G1, G2 };
}
