import type { NextConfig } from "next";

const hosted = process.env.HOSTING === "cloudflare";

const nextConfig: NextConfig = {
  // Cloudflare's adapter cannot run these two yet; every page failed with them on. See docs/production.md.
  cacheComponents: !hosted,
  partialPrefetching: !hosted,
  env: { HOSTED: hosted ? "1" : "" },
  poweredByHeader: false,
  // Private files are read while running and must never be packed into a deployment.
  outputFileTracingExcludes: { "/**": ["./credentials/**", "./tokens/**", "./data/**", "./snapshots/**", "./.env*"] },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  redirects: async () => [
    { source: "/", destination: "/traffic/search-metrics", permanent: false },
    { source: "/keywords", destination: "/keywords/targeted", permanent: false },
    // Browsers ask for this by themselves while a page is still loading.
    { source: "/favicon.ico", destination: "/icon.png", permanent: false },
    { source: "/reports", destination: "/reports/monthly", permanent: false },
  ],
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Robots-Tag", value: "noindex, nofollow" },
      ],
    },
  ],
};

export default nextConfig;
