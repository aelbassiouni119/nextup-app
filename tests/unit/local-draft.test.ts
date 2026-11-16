import { expect, test } from "vitest";
import { clearLocalDraft, loadLocalDraft, saveLocalDraft, type DraftStore } from "@/lib/local-draft";

function memory(): DraftStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

const now = new Date("2026-11-16T12:00:00Z");

test("what was typed comes back for the same person and week", () => {
  const store = memory();
  saveLocalDraft(store, "user-1", "round-1", { title: "Bowling", notes: "" }, now);
  expect(loadLocalDraft(store, "user-1", "round-1", now)).toEqual({ title: "Bowling", notes: "" });
});

test("another person or another week gets nothing", () => {
  const store = memory();
  saveLocalDraft(store, "user-1", "round-1", { title: "Bowling" }, now);
  expect(loadLocalDraft(store, "user-2", "round-1", now)).toBeNull();
  expect(loadLocalDraft(store, "user-1", "round-2", now)).toBeNull();
});

test("a draft older than 30 days is ignored and removed", () => {
  const store = memory();
  saveLocalDraft(store, "user-1", "round-1", { title: "Bowling" }, new Date("2026-10-01T12:00:00Z"));
  expect(loadLocalDraft(store, "user-1", "round-1", now)).toBeNull();
  expect(store.data.size).toBe(0);
});

test("clearing removes it", () => {
  const store = memory();
  saveLocalDraft(store, "user-1", "round-1", { title: "Bowling" }, now);
  clearLocalDraft(store, "user-1", "round-1");
  expect(loadLocalDraft(store, "user-1", "round-1", now)).toBeNull();
});

test("broken or foreign content is ignored; a store that throws does not break the form", () => {
  const store = memory();
  store.data.set("nextup:draft:user-1:round-1", "{not json");
  expect(loadLocalDraft(store, "user-1", "round-1", now)).toBeNull();
  store.data.set("nextup:draft:user-1:round-1", JSON.stringify({ at: now.toISOString(), values: { title: 5 } }));
  expect(loadLocalDraft(store, "user-1", "round-1", now)).toBeNull();

  const failing: DraftStore = {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("full"); },
    removeItem: () => { throw new Error("blocked"); },
  };
  expect(loadLocalDraft(failing, "user-1", "round-1", now)).toBeNull();
  expect(() => saveLocalDraft(failing, "user-1", "round-1", { title: "x" }, now)).not.toThrow();
  expect(() => clearLocalDraft(failing, "user-1", "round-1")).not.toThrow();
});
