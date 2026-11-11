import { expect, test } from "vitest";
import { admin, expectError } from "./helpers";
import { groupOf } from "./loop";

const valid = {
  week_start_dow: 5,
  week_start_time: "18:30",
  proposal_deadline_hours: 24,
  voting_hours: 24,
  resubmit_hours: 12,
  suspension_days: 14,
};

test("an admin changes the loop settings, and the change is logged", async () => {
  const g = await groupOf(3);
  const { error } = await g.users[0].client.rpc("update_loop_settings", { p_group: g.group, p_fields: valid });
  expect(error).toBeNull();
  const { data } = await admin.from("groups").select(Object.keys(valid).join(", ")).eq("id", g.group).single();
  expect(data).toEqual({ ...valid, week_start_time: "18:30:00" });
  const log = await admin.from("audit_log").select("action").eq("group_id", g.group).eq("action", "loop.settings_changed");
  expect(log.data).toHaveLength(1);
});

test("update_loop_settings rejects out-of-range values and non-admins", async () => {
  const g = await groupOf(3);
  const call = (user: number, fields: Record<string, unknown>) =>
    g.users[user].client.rpc("update_loop_settings", { p_group: g.group, p_fields: { ...valid, ...fields } });
  await expectError(call(1, {}), "forbidden");
  await expectError(call(0, { week_start_dow: 8 }), "invalid_input");
  await expectError(call(0, { proposal_deadline_hours: 121 }), "invalid_input");
  await expectError(call(0, { voting_hours: 0 }), "invalid_input");
  await expectError(call(0, { resubmit_hours: 73 }), "invalid_input");
  await expectError(call(0, { suspension_days: 10 }), "invalid_input");
  await expectError(call(0, { week_start_time: "25:00" }), "invalid_input");
  const { data } = await admin.from("groups").select("voting_hours, week_start_dow").eq("id", g.group).single();
  expect(data).toEqual({ voting_hours: 48, week_start_dow: 1 });
});
