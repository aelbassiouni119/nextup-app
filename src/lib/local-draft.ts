/**
 * Keeps what someone typed into the proposal form on their own device, so closing the tab
 * or losing the connection does not lose it. It never leaves the device; the server only
 * gets a draft when the person presses "Save draft" or submits.
 */
export type DraftStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type DraftValues = Record<string, string>;

const MAX_AGE_MS = 30 * 24 * 3_600_000;
const keyOf = (userId: string, roundId: string) => `nextup:draft:${userId}:${roundId}`;

export function saveLocalDraft(store: DraftStore, userId: string, roundId: string, values: DraftValues, now = new Date()): void {
  try {
    store.setItem(keyOf(userId, roundId), JSON.stringify({ at: now.toISOString(), values }));
  } catch {
    // Storage is full or blocked (private browsing): typing still works, it is just not kept.
  }
}

export function loadLocalDraft(store: DraftStore, userId: string, roundId: string, now = new Date()): DraftValues | null {
  try {
    const raw = store.getItem(keyOf(userId, roundId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { at?: unknown; values?: unknown };
    const at = typeof parsed.at === "string" ? Date.parse(parsed.at) : NaN;
    const values = parsed.values;
    const usable =
      !!values &&
      typeof values === "object" &&
      Object.values(values).every((value) => typeof value === "string") &&
      Number.isFinite(at);
    if (!usable || now.getTime() - at > MAX_AGE_MS) {
      store.removeItem(keyOf(userId, roundId));
      return null;
    }
    return values as DraftValues;
  } catch {
    return null;
  }
}

export function clearLocalDraft(store: DraftStore, userId: string, roundId: string): void {
  try {
    store.removeItem(keyOf(userId, roundId));
  } catch {
    // Nothing to do.
  }
}
