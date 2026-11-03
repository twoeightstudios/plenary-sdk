import { defineConfig } from "tsup";

// Transpiled per-file (no bundling) so `dist/runtime/**` mirrors `src/runtime/**`:
// the Nuxt module registers that directory with Nitro's bundler, which is what
// lets the server handler import `nitropack/runtime` (a bundle-time alias with
// no runtime counterpart in node_modules). ESM-only: Nuxt loads modules as ESM
// and nothing consumes a CJS build.
export default defineConfig({
  entry: ["src/**/*.ts"],
  bundle: false,
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
});
