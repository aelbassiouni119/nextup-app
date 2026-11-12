"use client";

/**
 * Last resort, when even the app's frame fails. It replaces the whole page, so it cannot use
 * the app's styles and carries its own (following the device's light or dark setting).
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "-apple-system, system-ui, sans-serif", colorScheme: "light dark" }}>
        <main style={{ minHeight: "100dvh", display: "flex", flexDirection: "column", justifyContent: "center", gap: 16, padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 24, margin: 0 }}>Something went wrong</h1>
          <p style={{ margin: 0, opacity: 0.7 }}>Next Up couldn&apos;t start. Try again in a moment.</p>
          <button type="button" onClick={reset} style={{ height: 48, borderRadius: 12, border: 0, fontSize: 16, fontWeight: 600, background: "#c8421c", color: "#fff" }}>
            Try again
          </button>
          {/* A full page load on purpose: the app's own navigation is what failed. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" style={{ color: "inherit" }}>
            Go home
          </a>
        </main>
      </body>
    </html>
  );
}
