import type { Metadata } from "next";
import { GroupForm } from "@/components/group-form";
import { PageHeader } from "@/components/page-header";
import { getMyGroups } from "@/server/data/group";

export const metadata: Metadata = { title: "New group" };

export default async function NewGroupPage() {
  const groups = await getMyGroups();
  const first = groups.length === 0;

  return (
    <main className="mx-auto max-w-md px-5 pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-[calc(env(safe-area-inset-bottom)+2rem)]">
      <PageHeader
        title={first ? "Create your group" : "New group"}
        subtitle="A private space for one circle of friends. You can invite people next."
        backHref={first ? undefined : "/"}
      />
      <GroupForm initial={{ name: "", description: "", timezone: "Europe/Zurich", currency: "CHF" }} />
    </main>
  );
}
