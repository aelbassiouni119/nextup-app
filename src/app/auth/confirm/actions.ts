"use server";

import { redirect } from "next/navigation";
import { safeNext } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

/** Exchanges the one-time token from the sign-in email for a session on this device. */
export async function confirmSignIn(formData: FormData): Promise<void> {
  const tokenHash = String(formData.get("token_hash") ?? "");
  const next = safeNext(String(formData.get("next") ?? ""));

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type: "email", token_hash: tokenHash });

  if (error) redirect("/sign-in?error=link_expired");
  redirect(next);
}
