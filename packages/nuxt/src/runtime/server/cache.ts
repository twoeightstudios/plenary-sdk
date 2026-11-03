/**
 * Purging Nitro's response cache by path. Nitro has no cache tags: a cached
 * response lives under a storage key derived from the request URL, so
 * revalidating a path means finding and removing the keys that belong to it.
 *
 * `defineCachedEventHandler` (and the `cache`/`swr`/`isr` route rules, which
 * wrap handlers in it) store entries as
 *
 *     cache:nitro:routes:<name>:<pathname>.<hash>[:<header>.<hash>…].json
 *     cache:nitro:handlers:<name>:<pathname>.<hash>[:<header>.<hash>…].json
 *
 * where `<pathname>` is the URL path with every non-word character stripped
 * and cut to 16 characters (`/news/hello-world` → `newshelloworld`, `/` →
 * `index`) and `<hash>` digests the full URL including its query string. The
 * hash is not recomputed here; entries are matched on the pathname part, so a
 * purge of `/news/hello-world` also removes `/news/hello-world?utm=x` — every
 * cached variant of the page — and, for paths whose stripped form exceeds 16
 * characters, any other page sharing that prefix. Over-purging is harmless:
 * the next request regenerates the page.
 */

/** The slice of Nitro's `useStorage("cache")` the purge needs. Structural so
 * the published types don't depend on `unstorage`. */
export interface CacheStorage {
  getKeys(base?: string): Promise<string[]>;
  removeItem(key: string): Promise<void>;
}

/** Cache groups whose keys follow the request-path convention: route rules
 * and `defineCachedEventHandler`. `nitro:functions` keys are caller-defined
 * and left alone. */
const PATH_KEYED_GROUPS = ["nitro:routes", "nitro:handlers"];

/** The `<pathname>` part Nitro files a path's cached responses under. */
export function cacheKeyPathname(path: string): string {
  const pathname = path.split(/[?#]/, 1)[0] ?? "";
  let decoded: string;
  try {
    decoded = decodeURI(pathname);
  } catch {
    return "-";
  }
  return decoded.replace(/\W/g, "").slice(0, 16) || "index";
}

/** Removes every cached response filed under one of `paths`. Returns the
 * number of entries removed. */
export async function purgeCachedPaths(storage: CacheStorage, paths: string[]): Promise<number> {
  if (paths.length === 0) return 0;
  const wanted = new Set(paths.map(cacheKeyPathname));
  const matches: string[] = [];
  for (const group of PATH_KEYED_GROUPS) {
    for (const key of await storage.getKeys(group)) {
      // key = <group>:<name>:<pathname>.<hash>[:…].json
      const pathname = key.slice(group.length + 1).split(":")[1]?.split(".")[0];
      if (pathname !== undefined && wanted.has(pathname)) matches.push(key);
    }
  }
  await Promise.all(matches.map((key) => storage.removeItem(key)));
  return matches.length;
}
