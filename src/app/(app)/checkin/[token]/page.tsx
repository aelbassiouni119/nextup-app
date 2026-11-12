import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { TokenCheckin } from "./token-checkin";

export const metadata: Metadata = { title: "Check in" };

/**
 * Where a check-in QR code leads when it is scanned with the phone's own Camera app.
 * Nothing happens until the person presses the button, so previews and prefetches of the
 * link cannot use the code up.
 */
export default async function TokenCheckinPage({ params }: PageProps<"/checkin/[token]">) {
  const { token } = await params;
  return (
    <main className="mx-auto max-w-md px-5 pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)]">
      <PageHeader title="Check in" backHref="/" />
      <TokenCheckin token={token} />
    </main>
  );
}
