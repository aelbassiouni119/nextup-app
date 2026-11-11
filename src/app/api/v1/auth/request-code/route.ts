import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/safe-next";
import { requestCodeSchema } from "@/lib/validation";
import { adminClient } from "@/server/admin";
import { decideCodeRequest, sendSignInCode } from "@/server/auth/request-code";

const WINDOW_SECONDS = 15 * 60;
const MAX_PER_EMAIL = 5;
const MAX_PER_IP = 20;

async function withinLimit(key: string, max: number): Promise<boolean> {
  const { data, error } = await adminClient().rpc("check_rate_limit", {
    p_key: key,
    p_max: max,
    p_window_seconds: WINDOW_SECONDS,
  });
  if (error) throw error;
  return data === true;
}

/**
 * Sends a sign-in code if the address is allowed one.
 * The answer is the same whether or not it was sent, so this endpoint cannot be used
 * to find out which emails have accounts.
 */
export async function POST(request: NextRequest) {
  const parsed = requestCodeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { email, inviteToken, next } = parsed.data;

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const allowed = (await withinLimit(`code:ip:${ip}`, MAX_PER_IP)) &&
    (await withinLimit(`code:email:${email}`, MAX_PER_EMAIL));
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const decision = await decideCodeRequest({ email, inviteToken });
  if (decision !== "deny") {
    try {
      await sendSignInCode(email, decision, safeNext(next));
    } catch (error) {
      console.error("request-code: sending failed", error);
    }
  }

  return NextResponse.json({ ok: true });
}
