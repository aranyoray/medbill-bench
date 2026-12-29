import type { NextConfig } from "next";

// Open CORS on everything a notebook might fetch: the static JSON API and the
// download files. They are plain files in public/, so there is no server cost.
const openCors = [
  { key: "Access-Control-Allow-Origin", value: "*" },
  { key: "Access-Control-Allow-Methods", value: "GET, HEAD, OPTIONS" },
  { key: "Access-Control-Allow-Headers", value: "*" },
  { key: "Cache-Control", value: "public, max-age=300, s-maxage=86400, stale-while-revalidate=604800" },
];

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Code pages that are not prebuilt are rendered on first request, so the
  // lookup files have to travel with that route's server bundle.
  outputFileTracingIncludes: {
    "/code/\\[code\\]": ["./generated/**/*"],
    "/*": ["./generated/*.json", "./generated/*.md"],
  },
  async headers() {
    return [
      { source: "/api/:path*", headers: openCors },
      { source: "/downloads/:path*", headers: openCors },
    ];
  },
};

export default config;
