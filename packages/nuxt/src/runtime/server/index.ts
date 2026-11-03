/**
 * @plenary/nuxt/server — the server side of the Nuxt integration: a webhook
 * handler that purges Nitro's response cache for the paths an entry event
 * touches. Import it from `server/` routes; the `@plenary/nuxt` module must
 * be enabled for it to reach Nitro's storage.
 *
 * The path planner (`entryUrl`, `planRevalidation`) is `@plenary/client`'s and
 * is imported from there: re-exporting it here would make Nitro's bundler warn
 * about unused external imports on every build of a route that doesn't use it.
 */

export { createRevalidateHandler } from "./revalidate.js";
export { purgeCachedPaths, cacheKeyPathname, type CacheStorage } from "./cache.js";
export type { RevalidateOptions, RevalidatePaths, RevalidationPlan } from "@plenary/client";
