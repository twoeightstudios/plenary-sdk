import { defineEventHandler, setResponseStatus, toWebRequest } from "h3";
import { useStorage } from "nitropack/runtime";
import {
  parseWebhookRequest,
  planRevalidation,
  PlenaryWebhookError,
  type RevalidateOptions,
} from "@plenary/client";
import { purgeCachedPaths } from "./cache.js";

/**
 * Builds a Nitro event handler that turns Plenary entry webhooks into cache
 * purges: every cached response of the entry's paths — `swr`/`cache` route
 * rules and `defineCachedEventHandler` routes — is removed, so the next
 * request renders fresh content.
 *
 * ```ts
 * // server/api/revalidate.post.ts
 * import { createRevalidateHandler } from "@plenary/nuxt/server";
 *
 * export default createRevalidateHandler({
 *   secret: useRuntimeConfig().plenaryWebhookSecret,
 * });
 * ```
 *
 * With no `paths` map, each event revalidates the entry's own URL (folder
 * path + slug). Point the webhook at the route, subscribed to the entry
 * events, with the secret in an `x-plenary-secret` header.
 *
 * The console's Test button gets a dry run: a 200 reporting what would have
 * been purged, without touching the cache.
 */
export function createRevalidateHandler(options: RevalidateOptions) {
  return defineEventHandler(async (event) => {
    let payload;
    try {
      payload = await parseWebhookRequest(toWebRequest(event), options);
    } catch (err) {
      if (err instanceof PlenaryWebhookError) {
        setResponseStatus(event, err.status);
        return { message: err.message };
      }
      throw err;
    }

    const plan = planRevalidation(payload, options);
    if (!plan.relevant) {
      return { revalidated: false, ignored: payload.event };
    }
    if (plan.test) {
      return { test: true, paths: plan.paths };
    }
    const purged = await purgeCachedPaths(useStorage("cache"), plan.paths);
    return { revalidated: true, paths: plan.paths, purged };
  });
}
