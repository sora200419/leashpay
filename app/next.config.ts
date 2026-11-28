import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // @anchor-lang/core's browser build keeps a `require("fs")` inside NodeWallet.local(), which only
    // runs in Node. Resolve it to an empty module in browser bundles so the build does not fail.
    resolveAlias: {
      fs: { browser: "./lib/empty-module.ts" },
    },
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
