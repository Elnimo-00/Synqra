import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Static export: plain HTML/JS in out/, served by nginx (see Dockerfile / nginx.conf.template),
  // which also proxies /api and /auth to backend-api. Every page is client-rendered.
  output: "export",
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
