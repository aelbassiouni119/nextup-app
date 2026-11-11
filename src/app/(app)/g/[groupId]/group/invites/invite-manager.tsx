"use client";

import { Check, Copy, Share } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { controlClass, Field } from "@/components/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { messageFor } from "@/lib/errors";
import { createClient } from "@/lib/supabase/browser";
import { fieldErrors, INVITE_EXPIRY_HOURS, inviteSchema } from "@/lib/validation";

export type Invitation = {
  id: string;
  email: string | null;
  max_uses: number;
  uses: number;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
};

type Props = {
  groupId: string;
  groupName: string;
  timezone: string;
  invitations: Invitation[];
  appUrl: string;
};

const EXPIRY_LABELS: Record<number, string> = { 24: "1 day", 72: "3 days", 168: "7 days", 720: "30 days" };

type Status = "active" | "used" | "expired" | "revoked";

function statusOf(invitation: Invitation, now: number): Status {
  if (invitation.revoked_at) return "revoked";
  if (invitation.uses >= invitation.max_uses) return "used";
  if (new Date(invitation.expires_at).getTime() <= now) return "expired";
  return "active";
}

export function InviteManager({ groupId, groupName, timezone, invitations, appUrl }: Props) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [expiresHours, setExpiresHours] = useState<number>(168);
  const [maxUses, setMaxUses] = useState("1");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  // Captured once so the list does not change status between renders.
  const [now] = useState(() => Date.now());

  const formatDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: timezone });
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function create(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setLink(null);

    const parsed = inviteSchema.safeParse({ email, expiresHours, maxUses: Number(maxUses) });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setPending(true);

    const { data, error } = await createClient().rpc("create_invitation", {
      p_group: groupId,
      p_email: parsed.data.email ?? null,
      p_expires_hours: parsed.data.expiresHours,
      p_max_uses: parsed.data.email ? 1 : parsed.data.maxUses,
    });
    setPending(false);

    if (error) {
      setFormError(messageFor(error.message));
      return;
    }
    setLink(`${appUrl}/invite/${data[0].token}`);
    setCopied(false);
    setEmail("");
    router.refresh();
  }

  async function copy() {
    if (!link) return;
    await navigator.clipboard.writeText(link);
    setCopied(true);
  }

  async function share() {
    if (!link) return;
    try {
      await navigator.share({ title: `Join ${groupName} on Next Up`, url: link });
    } catch {
      // The person closed the share sheet.
    }
  }

  async function revoke(invitation: Invitation) {
    const { error } = await createClient().rpc("revoke_invitation", { p_id: invitation.id });
    if (error) return messageFor(error.message);
    router.refresh();
  }

  return (
    <div className="space-y-8">
      <form onSubmit={create} className="space-y-5 rounded-card bg-card p-5" noValidate>
        <h2 className="text-lg font-semibold tracking-tight">New invitation</h2>

        <Field
          id="invite-email"
          label="Email"
          hint="Optional. If set, only this address can use the link."
          error={errors.email}
        >
          <input
            id="invite-email"
            type="email"
            inputMode="email"
            autoCapitalize="none"
            autoComplete="off"
            className={controlClass}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={!!errors.email}
          />
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field id="invite-expiry" label="Expires after">
            <select
              id="invite-expiry"
              className={controlClass}
              value={expiresHours}
              onChange={(e) => setExpiresHours(Number(e.target.value))}
            >
              {INVITE_EXPIRY_HOURS.map((hours) => (
                <option key={hours} value={hours}>
                  {EXPIRY_LABELS[hours]}
                </option>
              ))}
            </select>
          </Field>
          <Field id="invite-uses" label="People" error={errors.maxUses}>
            <input
              id="invite-uses"
              type="number"
              inputMode="numeric"
              min={1}
              max={50}
              className={controlClass}
              value={email.trim() ? "1" : maxUses}
              onChange={(e) => setMaxUses(e.target.value)}
              disabled={!!email.trim()}
              aria-invalid={!!errors.maxUses}
            />
          </Field>
        </div>

        {formError && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}

        <Button type="submit" size="lg" className="h-12 w-full text-base" disabled={pending}>
          {pending ? "Creating…" : "Create invite link"}
        </Button>

        {link && (
          <div className="space-y-3 rounded-2xl bg-muted p-4" role="status">
            <p className="text-sm font-medium">
              Copy this link now. For safety it is shown only once.
            </p>
            <p data-testid="invite-link" className="font-mono text-[13px] break-all text-muted-foreground">
              {link}
            </p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" className="h-11 flex-1" onClick={copy}>
                {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                {copied ? "Copied" : "Copy link"}
              </Button>
              {canShare && (
                <Button type="button" variant="outline" className="h-11 flex-1" onClick={share}>
                  <Share aria-hidden />
                  Share
                </Button>
              )}
            </div>
          </div>
        )}
      </form>

      <section aria-labelledby="sent-heading">
        <h2 id="sent-heading" className="mb-3 px-1 text-lg font-semibold tracking-tight">
          Sent invitations
        </h2>
        {invitations.length === 0 ? (
          <p className="rounded-card bg-card px-5 py-6 text-[15px] text-muted-foreground">
            No invitations yet. Create a link above and send it to a friend.
          </p>
        ) : (
          <ul className="divide-y overflow-hidden rounded-card bg-card">
            {invitations.map((invitation) => {
              const status = statusOf(invitation, now);
              return (
                <li key={invitation.id} className="flex min-h-16 items-center gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[16px] font-medium">
                      {invitation.email ?? "Anyone with the link"}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Used {invitation.uses}/{invitation.max_uses} · expires{" "}
                      {formatDate.format(new Date(invitation.expires_at))}
                    </p>
                  </div>
                  {status === "active" ? (
                    <Button variant="destructive" className="h-11" onClick={() => setRevoking(invitation)}>
                      Revoke
                    </Button>
                  ) : (
                    <Badge variant="secondary" className="capitalize">
                      {status}
                    </Badge>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {revoking && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setRevoking(null)}
          title="Revoke this invitation?"
          description="The link stops working immediately. People who already joined stay in the group."
          confirmLabel="Revoke"
          destructive
          onConfirm={() => revoke(revoking)}
        />
      )}
    </div>
  );
}
