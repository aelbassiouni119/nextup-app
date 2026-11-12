import { NextResponse, type NextRequest } from "next/server";
import { reconcileMoves } from "@/server/media/store";
import { deliverPending } from "@/server/push/deliver";
import { checkJobSecret } from "@/server/push/secret";
import { vapidSender } from "@/server/push/vapid";

// Sending a full batch takes a while; give the function room on hosts that enforce a limit.
export const maxDuration = 60;

/**
 * Called by the database's scheduler (never by a browser), every minute in which there is
 * something to do. Sends push notifications that are waiting, and finishes photo moves that
 * were interrupted.
 * Requires the shared secret; without push keys configured there is nothing here.
 */
export async function POST(request: NextRequest) {
  if (!checkJobSecret(request.headers.get("x-job-secret"), process.env.PUSH_WEBHOOK_SECRET)) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const send = vapidSender();
  const pushed = send ? await deliverPending(send) : null;
  const repaired = await reconcileMoves().catch(() => 0);
  return NextResponse.json({ pushed, repaired });
}
