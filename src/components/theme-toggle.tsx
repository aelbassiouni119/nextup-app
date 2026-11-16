"use client";

import { Moon, Sun } from "lucide-react";

/**
 * Switches between the light and dark theme and remembers the choice on this device.
 * Both icons are rendered and CSS shows the right one, so the server and the browser
 * produce the same HTML whatever the theme is.
 */
export function ThemeToggle() {
  function toggle() {
    const root = document.documentElement;
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem("theme", next);
    } catch {
      // Private browsing: the choice lasts until the page is reloaded.
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label="Switch between light and dark theme"
      className="flex size-10 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Moon className="size-[21px] dark:hidden" aria-hidden />
      <Sun className="hidden size-[21px] dark:block" aria-hidden />
    </button>
  );
}
