# @plenary/nuxt

Nuxt glue for Plenary: turn entry webhooks into Nitro cache purges, so pages
cached with `swr`/`cache` route rules or `defineCachedEventHandler` are
regenerated the moment content changes.

## Setup

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ["@plenary/nuxt"],
  runtimeConfig: {
    plenaryWebhookSecret: "", // NUXT_PLENARY_WEBHOOK_SECRET
  },
  routeRules: {
    "/news/**": { swr: 3600 },
  },
});
```

```ts
// server/api/revalidate.post.ts
import { createRevalidateHandler } from "@plenary/nuxt/server";

export default createRevalidateHandler({
  secret: useRuntimeConfig().plenaryWebhookSecret,
});
```

The module has no options. It registers the package's server runtime with
Nitro's bundler so the handler can reach Nitro's cache storage. Without it the
route answers 500 and the server log says `Package import specifier
"#nitro-internal-virtual/storage" is not defined`: Nitro's storage only exists
inside the Nitro bundle.

In the Plenary console, add a webhook on each model pointing at
`/api/revalidate`, subscribed to the entry events, with the secret in an
`x-plenary-secret` custom header (marked secret). That's the whole setup: every
event purges the cached responses of the entry's own URL, built from its folder
path and slug (`/news` + `hello-world` → `/news/hello-world`), and the next
request renders it fresh.

When a model's URLs don't mirror folder + slug, or other pages show its
content, map it:

```ts
export default createRevalidateHandler({
  secret: useRuntimeConfig().plenaryWebhookSecret,
  paths: {
    "blog-post": ({ entry }) => ["/blog", `/blog/${entry.slug}`],
    "global-settings": "/",           // fixed path or list also fine
  },
});
```

A mapped model replaces the default URL; compose with `entryUrl` from
`@plenary/client` to keep it. Unmapped slugless entries (singletons) revalidate nothing. The
`events` option narrows which entry events fire (default: every entry event the webhook delivers —
revalidation is idempotent, so over-firing beats a stale page). The console's
**Test** button gets a dry run: a 200 reporting the paths it would have
purged.

The handler answers 401/405/400 for requests that will never succeed, so bad
deliveries fail fast in the delivery log instead of retrying for seven hours.
A successful delivery reports `purged`, the number of cache entries removed:
a persistent `0` for a page you know is cached usually means the cache lives
somewhere the handler can't see (below).

## What gets purged

Nitro has no cache tags. A cached response is stored under a key derived from
its request URL (`cache:nitro:routes:_:newshelloworld.<hash>.json` for
`/news/hello-world`), so the handler lists the `nitro:routes` and
`nitro:handlers` groups of `useStorage("cache")` and removes every entry filed
under one of the planned paths — all of a page's variants, including query
strings and `varies` headers. Nitro keeps only the first 16 word characters of
the path in the key, so a purge of a long path also removes pages sharing that
prefix (`/blog/2026/11/03/some-title` and `/blog/2026/11/03/some-other`). That
is harmless: the next request regenerates them.

Things the handler cannot reach:

- **Per-instance memory.** Nitro's default `cache` storage in production is
  in-memory, so on a platform that runs several instances the purge only hits
  the one that received the webhook. Mount a shared driver
  (`nitro.storage.cache` → Redis, Cloudflare KV, Vercel KV, …) so every
  instance sees it.
- **Platform ISR.** The `isr` route rule on Vercel and Netlify caches at the
  platform's CDN, outside Nitro's storage. Use `swr` with a shared cache
  driver instead, or purge through the platform's API.
- **`defineCachedFunction`.** Its keys are whatever your `getKey` returns, so
  the handler leaves the `nitro:functions` group alone. Give such functions a
  `maxAge` you can live with, or purge them yourself from a custom route built
  on `purgeCachedPaths` (exported here) and `planRevalidation` (from
  `@plenary/client`).
- **Custom `getKey`** on a cached handler, for the same reason.

## Authentication

Plenary does not sign webhook requests yet, so authentication is the shared
secret above (constant-time compared; also accepted as a `?secret=` query
parameter, names configurable via `secretHeader`/`secretQuery`). Payload
parsing, verification, and the path planning (`entryUrl`, `planRevalidation`)
live in `@plenary/client` for use outside Nuxt; HMAC verification will land
there when signing ships.
