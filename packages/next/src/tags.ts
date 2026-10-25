/**
 * Cache-tag conventions shared by the tagged fetch and the revalidation
 * handler. A page that fetches Plenary content through
 * {@link createTaggedFetch} is tagged with the model and entry it read, so the
 * webhook handler can revalidate every page that used a piece of content
 * without a path map.
 */

/** Tag carried by list reads of a model's content, which any entry event on
 * the model can change. */
export function modelTag(modelKey: string): string {
  return `plenary:model:${modelKey}`;
}

/** Tag for one entry. The content API addresses entries by slug or UUID, and a
 * webhook payload carries both, so both spellings are revalidated. */
export function entryTag(slugOrId: string): string {
  return `plenary:entry:${slugOrId}`;
}

/** Tag carried by every single-entry read of a model. A webhook revalidates it
 * only when an entry's slug or folder changes: the page at the old URL was
 * cached under the old slug, which the payload no longer names. */
export function modelEntriesTag(modelKey: string): string {
  return `plenary:model-entries:${modelKey}`;
}

/** Next.js extends `RequestInit` with `next`; declared locally so this package
 * compiles against the standard DOM lib. */
interface NextRequestInit extends RequestInit {
  next?: { tags?: string[]; revalidate?: number | false };
}

const CONTENT_URL = /\/api\/v1\/content\/([^/?#]+)(?:\/([^/?#]+))?/;

/** The slug a list read pins with `where: { slug }`, if it pins exactly one. */
function pinnedSlug(url: string): string | undefined {
  const query = url.split("?")[1]?.split("#")[0];
  if (!query) return undefined;
  const params = new URLSearchParams(query);
  const values = [...params.getAll("where:slug"), ...params.getAll("where:slug.$eq")];
  return values.length === 1 ? values[0] : undefined;
}

/**
 * Wraps a fetch implementation so Plenary content reads carry cache tags.
 * Pass it to `createClient`:
 *
 * ```ts
 * const plenary = createClient({ ...config, fetch: createTaggedFetch() });
 * ```
 *
 * A read of one entry, `/api/v1/content/{model}/{slugOrId}` or a list read
 * pinned with `where: { slug }`, is tagged with that entry, so editing another
 * entry leaves its page cached. Other GET requests to `/api/v1/content/{model}`
 * are tagged with the model. Anything else passes through untouched.
 */
export function createTaggedFetch(baseFetch: typeof fetch = fetch): typeof fetch {
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const match = method === "GET" ? CONTENT_URL.exec(url) : null;
    if (!match?.[1]) return baseFetch(input, init);

    const model = decodeURIComponent(match[1]);
    const entry = match[2] ? decodeURIComponent(match[2]) : pinnedSlug(url);
    const tags = entry ? [modelEntriesTag(model), entryTag(entry)] : [modelTag(model)];
    const next = (init as NextRequestInit | undefined)?.next;
    const merged: NextRequestInit = {
      ...init,
      next: { ...next, tags: [...(next?.tags ?? []), ...tags] },
    };
    return baseFetch(input, merged);
  }) as typeof fetch;
}
