/**
 * Cache-tag conventions shared by the tagged fetch and the revalidation
 * handler. A page that fetches Plenary content through
 * {@link createTaggedFetch} is tagged with the model and entry it read, so the
 * webhook handler can revalidate every page that used a piece of content
 * without a path map.
 */

/** Tag carried by every read of a model's content. */
export function modelTag(modelKey: string): string {
  return `plenary:model:${modelKey}`;
}

/** Tag for one entry. The content API addresses entries by slug or UUID, and a
 * webhook payload carries both, so both spellings are revalidated. */
export function entryTag(slugOrId: string): string {
  return `plenary:entry:${slugOrId}`;
}

/** Next.js extends `RequestInit` with `next`; declared locally so this package
 * compiles against the standard DOM lib. */
interface NextRequestInit extends RequestInit {
  next?: { tags?: string[]; revalidate?: number | false };
}

const CONTENT_URL = /\/api\/v1\/content\/([^/?#]+)(?:\/([^/?#]+))?/;

/**
 * Wraps a fetch implementation so Plenary content reads carry cache tags.
 * Pass it to `createClient`:
 *
 * ```ts
 * const plenary = createClient({ ...config, fetch: createTaggedFetch() });
 * ```
 *
 * GET requests to `/api/v1/content/{model}` are tagged with the model, and
 * `/api/v1/content/{model}/{slugOrId}` with the model and the entry. Anything
 * else passes through untouched.
 */
export function createTaggedFetch(baseFetch: typeof fetch = fetch): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const match = method === "GET" ? CONTENT_URL.exec(url) : null;
    if (!match?.[1]) return baseFetch(input, init);

    const tags = [modelTag(decodeURIComponent(match[1]))];
    if (match[2]) tags.push(entryTag(decodeURIComponent(match[2])));
    const next = (init as NextRequestInit | undefined)?.next;
    const merged: NextRequestInit = {
      ...init,
      next: { ...next, tags: [...(next?.tags ?? []), ...tags] },
    };
    return baseFetch(input, merged);
  }) as typeof fetch;
}
