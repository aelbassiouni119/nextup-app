import { z } from "zod";

const email = z.string().trim().toLowerCase().pipe(z.email());

export const requestCodeSchema = z.object({
  email,
  inviteToken: z.string().min(1).max(200).optional(),
  next: z.string().max(500).optional(),
});

/** Whether this runtime can work with the timezone (names differ slightly between runtimes). */
function isTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value.includes("/") || value === "UTC";
  } catch {
    return false;
  }
}

export const groupSchema = z.object({
  name: z.string().trim().min(1, "Give the group a name.").max(60, "Keep it under 60 characters."),
  description: z.string().trim().max(280, "Keep it under 280 characters."),
  timezone: z.string().refine(isTimezone, "Pick a timezone from the list."),
  currency: z.string().regex(/^[A-Z]{3}$/, "Use a 3-letter code like CHF or EUR."),
});

export const profileSchema = z.object({
  displayName: z.string().trim().min(1, "Enter your name.").max(40, "Keep it under 40 characters."),
  bio: z.string().trim().max(160, "Keep it under 160 characters."),
});

export const INVITE_EXPIRY_HOURS = [24, 72, 168, 720] as const;

export const inviteSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .transform((value) => value || undefined)
    .pipe(z.email("Enter a valid email address.").optional()),
  expiresHours: z.number().refine((value) => (INVITE_EXPIRY_HOURS as readonly number[]).includes(value)),
  maxUses: z.number().int().min(1, "At least 1.").max(50, "At most 50."),
});

/** First message per field, for showing next to form inputs. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const result: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "form");
    result[field] ??= issue.message;
  }
  return result;
}
