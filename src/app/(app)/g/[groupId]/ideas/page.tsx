import { Lightbulb } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Ideas" };

export default function IdeasPage() {
  return (
    <>
      <PageHeader title="Ideas" />
      <EmptyState icon={Lightbulb} title="No ideas saved yet" body="Things you'd like to do someday will collect here, ready for whoever organizes next." />
    </>
  );
}
