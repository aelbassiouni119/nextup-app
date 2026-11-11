import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

type Props = { title: string; subtitle?: string; backHref?: string; action?: ReactNode };

export function PageHeader({ title, subtitle, backHref, action }: Props) {
  return (
    <header className="mb-6">
      {backHref && (
        <Link
          href={backHref}
          className="-ml-2 mb-1 inline-flex h-11 items-center gap-0.5 rounded-lg px-2 text-[15px] font-medium text-primary"
        >
          <ChevronLeft className="size-5" aria-hidden />
          Back
        </Link>
      )}
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[30px] leading-tight font-bold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-[15px] text-muted-foreground">{subtitle}</p>}
        </div>
        {action}
      </div>
    </header>
  );
}
