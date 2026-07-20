import type { NextConfig } from "next";
import path from "path";

const config: NextConfig = {
  devIndicators: false,
  images: {
    unoptimized: true,
  },
  output: "standalone",
  // qmd and its native deps (llama.cpp, sqlite) must stay unbundled; search
  // degrades gracefully when the package is absent at runtime.
  serverExternalPackages: ["@tobilu/qmd", "node-llama-cpp", "better-sqlite3", "sqlite-vec"],
  outputFileTracingExcludes: {
    "*": [
      "**/node_modules/typescript/**",
      "**/node_modules/sharp/**",
      "**/node_modules/@img/**",
      "**/node_modules/detect-libc/**",
      "**/node_modules/semver/**",
      "**/node_modules/@tobilu/**",
      "**/node_modules/node-llama-cpp/**",
      "**/node_modules/@node-llama-cpp/**",
      "**/node_modules/better-sqlite3/**",
      "**/node_modules/sqlite-vec*/**",
      "**/node_modules/tree-sitter-*/**",
      "**/node_modules/web-tree-sitter/**",
    ],
  },
  turbopack: {
    root: path.resolve(__dirname),
  },
};

export default config;
