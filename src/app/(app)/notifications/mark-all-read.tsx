"use client";

import { useEffect } from "react";
import { createClient } from "@/lib/supabase/browser";

/**
 * Opening the list counts as reading it. The unread dots stay visible for this visit;
 * the bell is clear the next time a screen loads.
 */
export function MarkAllRead() {
  useEffect(() => {
    // The request is only sent once the query is awaited (`then`), so `void` alone would do nothing.
    createClient()
      .rpc("mark_notifications_read")
      .then(({ error }) => {
        if (error) console.error("mark_notifications_read failed", error.message);
      });
  }, []);
  return null;
}
