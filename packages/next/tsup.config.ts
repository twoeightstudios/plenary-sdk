import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/pages.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  external: ["next"],
});
