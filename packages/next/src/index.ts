/**
 * @plenary/next — Next.js glue for Plenary: webhook-driven cache revalidation
 * and cache-tagged content fetching. The Pages Router handler lives in
 * `@plenary/next/pages` so this entry stays free of `next` type imports.
 */

export { createRevalidateHandler } from "./revalidate.js";
export {
  entryUrl,
  planRevalidation,
  type RevalidateOptions,
  type RevalidatePaths,
  type RevalidationPlan,
} from "./resolve.js";
export { createTaggedFetch, modelTag, modelEntriesTag, entryTag } from "./tags.js";
