import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/** Entry point: opens the group the person joined most recently, or the create-group screen. */
export default async function Home() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/sign-in");

  const { data } = await supabase
    .from("group_members")
    .select("group_id")
    .eq("user_id", auth.user.id)
    .order("joined_at", { ascending: false })
    .limit(1);

  redirect(data?.[0] ? `/g/${data[0].group_id}` : "/groups/new");
}
