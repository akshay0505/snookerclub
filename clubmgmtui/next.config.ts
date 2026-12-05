import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    agentFeedback: true,
  },
  // Fully static site for Cloudflare Pages. No server features (see docs/00 section 7).
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: {
    // pnpm workspace: dependencies live in the repo root node_modules.
    root: path.join(import.meta.dirname, ".."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
