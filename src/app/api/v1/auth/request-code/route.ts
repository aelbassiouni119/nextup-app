import { after, NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/safe-next";
import { requestCodeSchema } from "@/lib/validation";
import { clientIp, handleCodeRequest } from "@/server/auth/request-code";

/**
 * Sends a sign-in code if the address is allowed one.
 * The answer is the same whether or not it was sent, and the email goes out after the
 * reply, so this endpoint does not reveal which addresses have accounts.
 */
export async function POST(request: NextRequest) {
  const parsed = requestCodeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const { email, inviteToken, next } = parsed.data;

  const result = await handleCodeRequest(
    { email, inviteToken, next: safeNext(next), ip: clientIp(request.headers) },
    { defer: (task) => after(task) },
  );

  return result === "rate_limited"
    ? NextResponse.json({ error: "rate_limited" }, { status: 429 })
    : NextResponse.json({ ok: true });
}
