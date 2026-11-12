/** Kinds of activity. Optional on ideas and proposals; used by the yearly recap. */
export const CATEGORIES = [
  { value: "food", label: "Food & drinks" },
  { value: "sports", label: "Sports" },
  { value: "outdoors", label: "Outdoors" },
  { value: "games", label: "Games" },
  { value: "culture", label: "Culture" },
  { value: "trip", label: "Trip" },
  { value: "party", label: "Party" },
  { value: "other", label: "Other" },
] as const;

export function categoryLabel(value: string | null | undefined): string | null {
  return CATEGORIES.find((c) => c.value === value)?.label ?? null;
}
