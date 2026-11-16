import { NextResponse, type NextRequest } from "next/server";
import { requestCodeSchema } from "@/lib/validation";
import { createClient } from "@/lib/supabase/server";
import { devCodesEnabled, devSignInToken } from "@/server/auth/dev-code";

/**
 * LOCAL DEVELOPMENT ONLY. Signs the browser in without a code. In any real deployment this
 * route does not exist (404): see `devCodesEnabled`.
 */
export async function POST(request: NextRequest) {
  if (!devCodesEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = requestCodeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_input" }, { status: 400 });

  const token = await devSignInToken(parsed.data.email, parsed.data.inviteToken);
  if (!token) return NextResponse.json({ error: "not_allowed" }, { status: 403 });

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ type: "email", token_hash: token });
  if (error) return NextResponse.json({ error: "sign_in_failed" }, { status: 500 });

  return NextResponse.json({ ok: true });
}
