import { NextResponse } from "next/server";
import { getUser } from "@/lib/supabase/server";
import { exportAccount } from "@/server/account/export";

/** Downloads everything the app holds about the signed-in person, as one JSON file. */
export async function GET() {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });

  return new NextResponse(JSON.stringify(await exportAccount(user.id), null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="next-up-export.json"',
      "Cache-Control": "private, no-store",
    },
  });
}
