/**
 * Browser-side push helpers shared by the settings screen and sign-out.
 */

/** This browser's push subscription, if it has one. */
export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Stores this browser's subscription for the signed-in person (moving it from whoever had it). */
export async function saveSubscription(subscription: PushSubscription, label: string): Promise<boolean> {
  const response = await fetch("/api/v1/push/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...subscription.toJSON(), label }),
  });
  return response.ok;
}

/**
 * Stops push on this device: removes it on the server and in the browser.
 * Called before signing out, so that the next person to use the device does not receive
 * the previous person's notifications.
 */
export async function forgetThisDevice(): Promise<void> {
  try {
    const subscription = await currentSubscription();
    if (!subscription) return;
    await fetch("/api/v1/push/subscribe", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });
    await subscription.unsubscribe();
  } catch {
    // Signing out must still work when this fails; the server drops dead devices on its own.
  }
}

export function deviceLabel(): string {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ? "iPhone or iPad" : /Android/.test(navigator.userAgent) ? "Android phone" : "Computer";
}
