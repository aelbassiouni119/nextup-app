"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { controlClass, Field } from "@/components/field";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { currentSubscription, deviceLabel, saveSubscription } from "@/lib/push-client";
import { createClient } from "@/lib/supabase/browser";

type Group = { key: string; label: string; description: string; kinds: string[] };
type Prefs = { pushEnabled: boolean; quietStart: string; quietEnd: string; timezone: string; mutedKinds: string[] };
type DeviceState = "checking" | "unsupported" | "needs_install" | "blocked" | "off" | "on";

type Props = { vapidKey: string | null; groups: Group[]; initial: Prefs; deviceCount: number };

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = base64url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const isInstalled = () =>
  window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Turn push on for this device, choose quiet hours, and pick what is worth a push. */
export function PushSettings({ vapidKey, groups, initial, deviceCount }: Props) {
  const router = useRouter();
  const [device, setDevice] = useState<DeviceState>("checking");
  const [prefs, setPrefs] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    async function detect(): Promise<DeviceState> {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        // On an iPhone, push only exists once the app is on the Home Screen.
        return isIos() && !isInstalled() ? "needs_install" : "unsupported";
      }
      if (Notification.permission === "denied") return "blocked";
      // Register the worker now, so that turning push on later can ask for permission
      // immediately on the tap (some browsers only allow the prompt right after a tap).
      await navigator.serviceWorker.register("/sw.js").catch(() => undefined);
      const subscription = await currentSubscription();
      if (!subscription) return "off";
      // The browser is subscribed. Make sure the server has it under the person who is
      // signed in now: the device may have belonged to someone else before.
      return (await saveSubscription(subscription, deviceLabel())) ? "on" : "off";
    }
    detect().then(setDevice).catch(() => setDevice("unsupported"));
  }, []);

  async function turnOn() {
    if (!vapidKey) return setNote({ kind: "error", text: "Push isn't set up on this server yet." });
    setBusy(true);
    setNote(null);
    try {
      // First thing after the tap, before anything else is awaited.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setDevice(permission === "denied" ? "blocked" : "off");
        if (permission === "default") setNote({ kind: "error", text: "Your phone didn't ask, or the question was dismissed. Tap again and choose Allow." });
        return;
      }
      const registration = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js"));
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidKey) });
      if (!(await saveSubscription(subscription, deviceLabel()))) throw new Error("save failed");
      setDevice("on");
      router.refresh();
    } catch {
      setNote({ kind: "error", text: "Couldn't turn notifications on. Try again." });
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setNote(null);
    try {
      const subscription = await currentSubscription();
      if (subscription) {
        await fetch("/api/v1/push/subscribe", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setDevice("off");
      router.refresh();
    } catch {
      setNote({ kind: "error", text: "Couldn't turn notifications off. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setNote(null);
    try {
      const response = await fetch("/api/v1/push/test", { method: "POST" });
      setNote(
        response.ok
          ? { kind: "ok", text: "Sent. It should arrive in a moment." }
          : { kind: "error", text: response.status === 429 ? "You've sent several tests. Try again in a few minutes." : "Couldn't send the test." },
      );
    } catch {
      setNote({ kind: "error", text: "Couldn't send the test. Check your connection." });
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNote(null);
    const { error } = await createClient().rpc("save_notification_preferences", {
      p_fields: {
        push_enabled: prefs.pushEnabled,
        quiet_start: prefs.quietStart,
        quiet_end: prefs.quietEnd,
        timezone: prefs.timezone,
        muted_kinds: prefs.mutedKinds,
      },
    });
    setBusy(false);
    setNote(error ? { kind: "error", text: messageFor(error.message) } : { kind: "ok", text: "Saved." });
    if (!error) router.refresh();
  }

  const toggleGroup = (group: Group, on: boolean) =>
    setPrefs((current) => ({
      ...current,
      mutedKinds: on ? current.mutedKinds.filter((k) => !group.kinds.includes(k)) : [...new Set([...current.mutedKinds, ...group.kinds])],
    }));

  const stateText: Record<DeviceState, string> = {
    checking: "Checking this device…",
    unsupported: "This browser can't receive push notifications.",
    needs_install: "On iPhone, add Next Up to your Home Screen first (steps below).",
    blocked: "Notifications are blocked for this site. Allow them in your phone's or browser's settings, then come back.",
    off: "Notifications are off on this device.",
    on: "Notifications are on for this device.",
  };

  return (
    <div className="space-y-8">
      <section className="rounded-card bg-card p-5" aria-labelledby="device-heading">
        <h2 id="device-heading" className="text-lg font-semibold tracking-tight">
          This device
        </h2>
        <p className="mt-1 mb-4 text-[15px] text-muted-foreground" role="status">
          {stateText[device]}
          {deviceCount > 0 && device !== "on" && ` You have ${deviceCount} other device${deviceCount === 1 ? "" : "s"} set up.`}
        </p>
        {device === "off" && (
          <Button size="lg" className="h-12 w-full text-base" onClick={turnOn} disabled={busy}>
            Turn on notifications on this device
          </Button>
        )}
        {device === "on" && (
          <div className="flex gap-2">
            <Button variant="outline" className="h-11 flex-1" onClick={sendTest} disabled={busy}>
              Send a test
            </Button>
            <Button variant="ghost" className="h-11 flex-1" onClick={turnOff} disabled={busy}>
              Turn off here
            </Button>
          </div>
        )}
      </section>

      <form onSubmit={save} className="space-y-5" noValidate>
        <h2 className="px-1 text-lg font-semibold tracking-tight">What to push</h2>
        <label className="flex min-h-14 items-center justify-between gap-4 rounded-card bg-card px-5 py-3">
          <span>
            <span className="block text-[16px] font-medium">Push notifications</span>
            <span className="block text-sm text-muted-foreground">On every device you&apos;ve set up.</span>
          </span>
          <input
            type="checkbox"
            className="size-6 accent-[var(--primary)]"
            checked={prefs.pushEnabled}
            onChange={(e) => setPrefs({ ...prefs, pushEnabled: e.target.checked })}
          />
        </label>

        <ul className="divide-y overflow-hidden rounded-card bg-card">
          {groups.map((group) => {
            const on = !group.kinds.every((k) => prefs.mutedKinds.includes(k));
            return (
              <li key={group.key}>
                <label className="flex min-h-16 items-center justify-between gap-4 px-5 py-3">
                  <span>
                    <span className="block text-[16px] font-medium">{group.label}</span>
                    <span className="block text-sm text-muted-foreground">{group.description}</span>
                  </span>
                  <input
                    type="checkbox"
                    className="size-6 accent-[var(--primary)]"
                    checked={on}
                    disabled={!prefs.pushEnabled}
                    onChange={(e) => toggleGroup(group, e.target.checked)}
                  />
                </label>
              </li>
            );
          })}
        </ul>

        <h2 className="px-1 pt-2 text-lg font-semibold tracking-tight">Quiet hours</h2>
        <div className="grid grid-cols-2 gap-4">
          <Field id="quiet-start" label="From">
            <input id="quiet-start" type="time" className={controlClass} value={prefs.quietStart} onChange={(e) => setPrefs({ ...prefs, quietStart: e.target.value })} />
          </Field>
          <Field id="quiet-end" label="Until">
            <input id="quiet-end" type="time" className={controlClass} value={prefs.quietEnd} onChange={(e) => setPrefs({ ...prefs, quietEnd: e.target.value })} />
          </Field>
        </div>
        <p className="px-1 text-sm text-muted-foreground">
          Nothing is pushed in between ({prefs.timezone.replaceAll("_", " ")} time); it arrives when quiet hours end. Leave both
          empty for none. The list inside the app always keeps everything.
        </p>

        {note && (
          <p role={note.kind === "error" ? "alert" : "status"} className={`text-sm ${note.kind === "error" ? "text-destructive" : "text-success"}`}>
            {note.text}
          </p>
        )}
        <Button type="submit" variant="outline" size="lg" className="h-12 w-full text-base" disabled={busy}>
          Save
        </Button>
      </form>

      {device === "needs_install" && <InstallGuide />}
    </div>
  );
}

/** How to get push on an iPhone: it only works for apps added to the Home Screen. */
export function InstallGuide() {
  const steps = [
    ["Open Next Up in Safari", "Push on iPhone only works from Safari's Home Screen apps."],
    ["Tap Share, then Add to Home Screen", "The Share button is the square with an arrow at the bottom of Safari."],
    ["Open Next Up from your Home Screen", "It opens like an app, without Safari's bars. Sign in there."],
    ["Come back to this screen and turn on notifications", "iPhone will ask once whether to allow them."],
  ];
  return (
    <section className="rounded-card bg-card p-5" aria-labelledby="install-heading">
      <h2 id="install-heading" className="mb-3 text-lg font-semibold tracking-tight">
        Notifications on iPhone
      </h2>
      <ol className="space-y-4">
        {steps.map(([title, detail], i) => (
          <li key={title} className="flex gap-3">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
              {i + 1}
            </span>
            <span>
              <span className="block text-[16px] font-medium">{title}</span>
              <span className="block text-sm text-muted-foreground">{detail}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
