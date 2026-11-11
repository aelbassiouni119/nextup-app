import { NextResponse, type NextRequest } from "next/server";
import { latestDevCode, devCodesEnabled } from "@/server/auth/dev-code";

/**
 * LOCAL DEVELOPMENT ONLY. Returns the sign-in code that was just emailed to the local mail
 * catcher, so the developer does not have to open the inbox. In any real deployment this
 * route does not exist (404): see `devCodesEnabled`.
 */
export async function GET(request: NextRequest) {
  if (!devCodesEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const email = request.nextUrl.searchParams.get("email")?.trim().toLowerCase() ?? "";
  const since = Number(request.nextUrl.searchParams.get("since"));
  if (!email || !Number.isFinite(since)) return NextResponse.json({ code: null });

  return NextResponse.json({ code: await latestDevCode(email, new Date(since)) });
}
