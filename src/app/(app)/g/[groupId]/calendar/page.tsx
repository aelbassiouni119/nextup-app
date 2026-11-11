import { CalendarDays } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Calendar" };

export default function CalendarPage() {
  return (
    <>
      <PageHeader title="Calendar" />
      <EmptyState icon={CalendarDays} title="Nothing planned yet" body="Approved activities, organizer weeks and voting deadlines will show up here." />
    </>
  );
}
