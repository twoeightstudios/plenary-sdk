/**
 * The revalidation decision, shared by the App Router and Pages Router
 * handlers: which paths (and tags) one webhook payload maps to. Pure — the
 * handlers own the framework calls.
 */

import {
  isEntryWebhookPayload,
  WEBHOOK_TEST_EVENT,
  type EntryWebhookEvent,
  type EntryWebhookPayload,
  type ParseWebhookOptions,
  type WebhookPayload,
} from "@plenary/client";
import { entryTag, modelEntriesTag, modelTag } from "./tags.js";

/** Paths for one model: a fixed path, a list, or a function of the payload.
 * A function may return `null`/`undefined` to revalidate nothing. */
export type RevalidatePaths =
  | string
  | string[]
  | ((payload: EntryWebhookPayload) => string | string[] | null | undefined);

export interface RevalidateOptions extends ParseWebhookOptions {
  /**
   * Extra or overriding paths per model key. A mapped model replaces the
   * default URL entirely — include `entryUrl(payload)` (exported) in the
   * returned list to keep it.
   */
  paths?: Record<string, RevalidatePaths>;
  /** Builds the default URL for unmapped models. Defaults to joining the
   * entry's folder `path` and `slug`; return `null` to skip. */
  entryUrl?: (payload: EntryWebhookPayload) => string | null | undefined;
  /** Entry events that trigger revalidation. Default: all five — revalidation
   * is idempotent and cheap, so over-firing beats a stale page. */
  events?: EntryWebhookEvent[];
  /** Also revalidate the `plenary:model:*` / `plenary:entry:*` cache tags used
   * by `createTaggedFetch`. App Router only. */
  tags?: boolean;
}

/** Default URL for an entry: folder path + slug (`/blog` + `spring-sale` →
 * `/blog/spring-sale`). A root-folder entry slugged `home` is the site's home
 * page, `/`. Entries without a slug (singletons) get no default. */
export function entryUrl(payload: EntryWebhookPayload): string | null {
  const { slug, path } = payload.entry;
  if (!slug) return null;
  const dir = path && path !== "/" ? path : "";
  if (!dir && slug === "home") return "/";
  return `${dir}/${slug}`;
}

export interface RevalidationPlan {
  /** Whether this payload is one the handler acts on. */
  relevant: boolean;
  /** True for the console's Test button — report, don't revalidate. */
  test: boolean;
  paths: string[];
  tags: string[];
}

/** Decides what one payload revalidates. */
export function planRevalidation(
  payload: WebhookPayload,
  options: RevalidateOptions,
): RevalidationPlan {
  const none = { relevant: false, test: false, paths: [], tags: [] };
  if (!isEntryWebhookPayload(payload)) return none;

  const test = payload.event === WEBHOOK_TEST_EVENT;
  if (!test && options.events && !options.events.includes(payload.event as EntryWebhookEvent)) {
    return none;
  }

  const modelKey = payload.model.key;
  const mapped = modelKey === undefined ? undefined : options.paths?.[modelKey];
  let paths: string | string[] | null | undefined;
  if (mapped === undefined) {
    paths = (options.entryUrl ?? entryUrl)(payload);
  } else {
    paths = typeof mapped === "function" ? mapped(payload) : mapped;
  }
  const pathList = paths == null ? [] : typeof paths === "string" ? [paths] : paths;

  const tags: string[] = [];
  if (options.tags) {
    if (modelKey) {
      tags.push(modelTag(modelKey));
      if (payload.changed.some((p) => p === "slug" || p === "path")) tags.push(modelEntriesTag(modelKey));
    }
    tags.push(entryTag(payload.entry.id));
    if (payload.entry.slug) tags.push(entryTag(payload.entry.slug));
  }

  return { relevant: true, test, paths: [...new Set(pathList)], tags };
}
