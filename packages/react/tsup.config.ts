import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/bridge.tsx"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  external: ["react", "react-dom"],
  esbuildOptions(options) {
    options.jsx = "automatic";
  },
});
