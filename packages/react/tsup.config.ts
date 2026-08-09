import { defineConfig } from "tsup";

// Transpiled per-file (no bundling): client components (Form, context, bridge)
// must keep their own `"use client"` directive in dist — a bundler folds them
// into shared chunks and drops the directive, which breaks React Server
// Component consumers (Next imports the package in a server route). Per-file
// output also leaves `@plenary/core`/`@plenary/client` as real imports, so
// error classes keep one identity between the site's client and this package.
export default defineConfig({
  // ESM-only: per-file CJS can't `require()` the ESM siblings of a
  // `"type": "module"` package, and nothing consumes the CJS build.
  entry: ["src/**/*.ts", "src/**/*.tsx"],
  bundle: false,
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  esbuildOptions(options) {
    options.jsx = "automatic";
  },
});
