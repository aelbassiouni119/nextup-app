import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

type Props = { icon: LucideIcon; title: string; body: string; action?: ReactNode };

export function EmptyState({ icon: Icon, title, body, action }: Props) {
  return (
    <section className="flex flex-col items-center rounded-card bg-card px-6 py-10 text-center">
      <span className="mb-4 flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-6" aria-hidden />
      </span>
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      <p className="mt-1 max-w-xs text-[15px] leading-relaxed text-muted-foreground">{body}</p>
      {action && <div className="mt-6 w-full max-w-xs">{action}</div>}
    </section>
  );
}
