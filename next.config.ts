import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The browser tests run their own dev server next to yours; it builds into its own folder.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // The floating dev badge sits on top of the tab bar on phone-sized screens.
  devIndicators: false,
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
