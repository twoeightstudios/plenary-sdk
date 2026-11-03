/**
 * The revalidation decision, shared by the App Router and Pages Router
 * handlers: which paths (and tags) one webhook payload maps to. The path
 * planning lives in `@plenary/client`; this adds the cache tags. Pure — the
 * handlers own the framework calls.
 */

import {
  planRevalidation as planPaths,
  isEntryWebhookPayload,
  type RevalidateOptions as PathOptions,
  type RevalidationPlan as PathPlan,
  type WebhookPayload,
} from "@plenary/client";
import { entryTag, modelEntriesTag, modelTag } from "./tags.js";

export { entryUrl, type RevalidatePaths } from "@plenary/client";

export interface RevalidateOptions extends PathOptions {
  /** Also revalidate the `plenary:model:*` / `plenary:entry:*` cache tags used
   * by `createTaggedFetch`. App Router only. */
  tags?: boolean;
}

export interface RevalidationPlan extends PathPlan {
  tags: string[];
}

/** Decides what one payload revalidates. */
export function planRevalidation(
  payload: WebhookPayload,
  options: RevalidateOptions,
): RevalidationPlan {
  const plan = planPaths(payload, options);
  const tags: string[] = [];
  if (plan.relevant && options.tags && isEntryWebhookPayload(payload)) {
    const modelKey = payload.model.key;
    if (modelKey) {
      tags.push(modelTag(modelKey));
      if (payload.changed.some((p) => p === "slug" || p === "path")) tags.push(modelEntriesTag(modelKey));
    }
    tags.push(entryTag(payload.entry.id));
    if (payload.entry.slug) tags.push(entryTag(payload.entry.slug));
  }
  return { ...plan, tags };
}
