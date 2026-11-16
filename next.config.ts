import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The browser tests run their own dev server next to yours; it builds into its own folder.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  experimental: {
    // Requests pass through the proxy (session refresh), which by default only buffers the
    // first 10 MB of a body. Photos may be up to 25 MB.
    proxyClientMaxBodySize: "26mb",
  },
  // The floating dev badge sits on top of the tab bar on phone-sized screens.
  devIndicators: false,
  // `npm run dev:phone`: lets a phone on the same Wi-Fi load the dev server's own files.
  allowedDevOrigins: process.env.DEV_PHONE_HOST ? [process.env.DEV_PHONE_HOST] : [],
  turbopack: {
    // Pin the project root; a stray lockfile in the home folder would otherwise confuse it.
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
