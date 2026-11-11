"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/browser";

/**
 * Opening the list counts as reading it. The unread dots stay visible for this visit;
 * the bell is clear the next time a screen loads.
 */
export function MarkAllRead() {
  useEffect(() => {
    void createClient().rpc("mark_notifications_read");
  }, []);
  return null;
}
