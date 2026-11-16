import { Banknote, CalendarClock, ExternalLink, MapPin, StickyNote, Tag } from "lucide-react";
import type { ReactNode } from "react";
import { categoryLabel } from "@/lib/categories";
import { formatMoney, formatTime, formatWhen, linkLabel } from "@/lib/format";
import { mapsHref } from "@/lib/loop-types";

type Activity = {
  description: string | null;
  starts_at: string | null;
  ends_at: string | null;
  location: string | null;
  map_url: string | null;
  event_url: string | null;
  cost_per_person: number | null;
  currency: string | null;
  notes: string | null;
  category?: string | null;
};

function Row({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex gap-3 py-2.5">
      <span className="mt-0.5 text-muted-foreground">{icon}</span>
      <div className="min-w-0 flex-1 text-[15px] leading-relaxed">{children}</div>
    </li>
  );
}

function safeUrl(url: string | null): string | null {
  return url && /^https?:\/\//i.test(url) ? url : null;
}

const linkClass = "font-medium text-primary underline-offset-4 hover:underline";

/** When, where, cost, links and notes of a proposed or approved activity. */
export function ActivityDetails({ activity, timezone }: { activity: Activity; timezone: string }) {
  const maps = safeUrl(mapsHref(activity));
  const link = safeUrl(activity.event_url);

  return (
    <div>
      {activity.description && (
        <p className="mb-3 text-[15px] leading-relaxed whitespace-pre-line text-muted-foreground">
          {activity.description}
        </p>
      )}
      <ul className="divide-y">
        {activity.starts_at && (
          <Row icon={<CalendarClock className="size-5" aria-hidden />}>
            <span className="font-medium">{formatWhen(new Date(activity.starts_at), timezone)}</span>
            {activity.ends_at && <> to {formatTime(new Date(activity.ends_at), timezone)}</>}
          </Row>
        )}
        {activity.location && (
          <Row icon={<MapPin className="size-5" aria-hidden />}>
            <span className="font-medium">{activity.location}</span>
            {maps && (
              <>
                <br />
                <a href={maps} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  Open in Maps
                </a>
              </>
            )}
          </Row>
        )}
        {activity.cost_per_person !== null && (
          <Row icon={<Banknote className="size-5" aria-hidden />}>
            <span className="font-medium">
              {formatMoney(Number(activity.cost_per_person), activity.currency ?? "CHF")}
            </span>
            {Number(activity.cost_per_person) > 0 && " per person"}
          </Row>
        )}
        {categoryLabel(activity.category) && (
          <Row icon={<Tag className="size-5" aria-hidden />}>{categoryLabel(activity.category)}</Row>
        )}
        {link && (
          <Row icon={<ExternalLink className="size-5" aria-hidden />}>
            <a href={link} target="_blank" rel="noopener noreferrer" className={`${linkClass} break-all`}>
              {linkLabel(link)}
            </a>
          </Row>
        )}
        {activity.notes && (
          <Row icon={<StickyNote className="size-5" aria-hidden />}>
            <span className="whitespace-pre-line">{activity.notes}</span>
          </Row>
        )}
      </ul>
    </div>
  );
}
