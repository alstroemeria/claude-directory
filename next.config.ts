import type { NextConfig } from "next";
import path from "path";

const config: NextConfig = {
  devIndicators: false,
  // Fixture dev servers (pnpm dev:empty / dev:fake, see README) need their own
  // build dir so they can run alongside the normal `pnpm dev` — `next dev`
  // takes an exclusive lock on distDir.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  images: {
    unoptimized: true,
  },
  output: "standalone",
  // qmd and its native deps (llama.cpp, sqlite) must stay unbundled; search
  // degrades gracefully when the package is absent at runtime, and is installed
  // on demand into a runtime sidecar (~/.claude-directory/engine) reached via
  // NODE_PATH.
  //
  // IMPORTANT: the standalone build MUST use webpack (`next build --webpack`),
  // not Turbopack. Turbopack rewrites the externalized `import("@tobilu/qmd")`
  // to a content-hashed specifier (e.g. `@tobilu/qmd-<hash>`) that no runtime
  // sidecar install can ever resolve — it ships broken with ERR_MODULE_NOT_FOUND
  // and search never loads. Webpack keeps the bare `@tobilu/qmd` specifier that
  // the NODE_PATH sidecar satisfies. See package.json `build`/`prepublishOnly`.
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
