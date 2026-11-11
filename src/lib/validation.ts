import { z } from "zod";

const email = z.string().trim().toLowerCase().pipe(z.email());

export const requestCodeSchema = z.object({
  email,
  inviteToken: z.string().min(1).max(200).optional(),
  next: z.string().max(500).optional(),
});
