import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { deleteAccount } from "@/server/account/delete";

/**
 * Deletes the signed-in person's account. Body: `{ confirmEmail }`, which must be their own
 * email address, typed by them as confirmation.
 */
export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const typed = typeof body?.confirmEmail === "string" ? body.confirmEmail.trim().toLowerCase() : "";
  if (!typed || typed !== (auth.user.email ?? "").toLowerCase()) {
    return NextResponse.json({ error: "confirmation_mismatch" }, { status: 400 });
  }

  try {
    await deleteAccount(auth.user.id);
  } catch (error) {
    const code = error instanceof Error && error.message === "owner_required" ? "owner_required" : "delete_failed";
    return NextResponse.json({ error: code }, { status: code === "owner_required" ? 409 : 500 });
  }

  await supabase.auth.signOut().catch(() => undefined); // clears this browser's session cookies
  return NextResponse.json({ ok: true });
}
