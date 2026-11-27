import type { NextConfig } from "next";

// Every screen is per-user and reads the session, so the app renders
// dynamically rather than using Cache Components.
const nextConfig: NextConfig = {
  // The channel covers are drawn with the fonts bundled in assets/fonts, which
  // are read from disk: they must travel with the routes that draw them.
  outputFileTracingIncludes: {
    "/api/brand/cover/[platform]": ["./assets/fonts/*"],
    "/api/cron/cover": ["./assets/fonts/*"],
    // "Keep these covers in my Brand Kit" draws them from this page.
    "/brain/kit/covers": ["./assets/fonts/*"],
    // The Guide's owner-only parts are read from these documents.
    "/guide": ["./docs/clients/*.md", "./SETUP_CHECKLIST.md"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
        ],
      },
    ];
  },
};

export default nextConfig;
