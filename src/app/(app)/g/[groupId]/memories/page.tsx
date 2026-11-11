import { Images } from "lucide-react";
import type { Metadata } from "next";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "Memories" };

export default function MemoriesPage() {
  return (
    <>
      <PageHeader title="Memories" />
      <EmptyState icon={Images} title="No memories yet" body="Every activity you finish together lands here, with its photos." />
    </>
  );
}
