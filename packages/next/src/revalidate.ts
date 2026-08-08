import { revalidatePath, revalidateTag } from "next/cache";
import { parseWebhookRequest, PlenaryWebhookError } from "@plenary/client";
import { planRevalidation, type RevalidateOptions } from "./resolve.js";

/**
 * Builds an App Router route handler that turns Plenary entry webhooks into
 * `revalidatePath`/`revalidateTag` calls.
 *
 * ```ts
 * // app/api/revalidate/route.ts
 * export const POST = createRevalidateHandler({
 *   secret: process.env.PLENARY_WEBHOOK_SECRET!,
 * });
 * ```
 *
 * With no `paths` map, each event revalidates the entry's own URL (folder
 * path + slug). Point the webhook at the route, subscribed to the entry
 * events, with the secret in an `x-plenary-secret` header.
 *
 * The console's Test button gets a dry run: a 200 reporting what would have
 * been revalidated, without touching the cache.
 */
export function createRevalidateHandler(
  options: RevalidateOptions,
): (request: Request) => Promise<Response> {
  return async (request) => {
    let payload;
    try {
      payload = await parseWebhookRequest(request, options);
    } catch (err) {
      if (err instanceof PlenaryWebhookError) {
        return Response.json({ message: err.message }, { status: err.status });
      }
      throw err;
    }

    const plan = planRevalidation(payload, options);
    if (!plan.relevant) {
      return Response.json({ revalidated: false, ignored: payload.event });
    }
    if (plan.test) {
      return Response.json({ test: true, paths: plan.paths, tags: plan.tags });
    }
    for (const path of plan.paths) revalidatePath(path);
    for (const tag of plan.tags) revalidateTag(tag);
    return Response.json({ revalidated: true, paths: plan.paths, tags: plan.tags });
  };
}
