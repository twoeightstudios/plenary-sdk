import { createResolver, defineNuxtModule } from "@nuxt/kit";
import type { NuxtModule } from "@nuxt/schema";

/**
 * The `@plenary/nuxt` module. It has no options: its one job is to hand the
 * package's server runtime to Nitro's bundler, so a route built with
 * `createRevalidateHandler` (from `@plenary/nuxt/server`) can reach Nitro's
 * cache storage. `nitropack/runtime` only exists inside the Nitro bundle —
 * loaded from node_modules at runtime it fails with `Package import specifier
 * "#nitro-internal-virtual/storage" is not defined` — so the runtime
 * directory is transpiled (inlined) rather than left external.
 *
 * ```ts
 * // nuxt.config.ts
 * export default defineNuxtConfig({ modules: ["@plenary/nuxt"] });
 * ```
 */
const module: NuxtModule = defineNuxtModule({
  meta: {
    name: "@plenary/nuxt",
    configKey: "plenary",
    compatibility: { nuxt: ">=4.0.0" },
  },
  setup(_options, nuxt) {
    const { resolve } = createResolver(import.meta.url);
    nuxt.options.build.transpile.push(resolve("./runtime"));
  },
});

export default module;
