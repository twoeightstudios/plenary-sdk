# Plenary JS SDK

The client, renderer, and preview bridge that make Plenary a *hybrid* CMS: fetch content,
render a Page's component tree, and act as the live-preview surface for the console's page
builder.

## Packages

| Package | Role |
|---|---|
| [`@plenary/core`](packages/core) | Types only: DOM nodes, component registration, prop definitions, and the postMessage protocol. Zero deps, no runtime. |
| [`@plenary/client`](packages/client) | Framework-free API client: content fetch + public form submission + query builder. *(Phase 2)* |
| [`@plenary/react`](packages/react) | React renderer, component registry, built-in components, and the preview bridge. *(Phase 4–5)* |
| [`@plenary/next`](packages/next) | Next.js glue: webhook → cache revalidation handlers (App + Pages Router) and cache-tagged fetch. |
| [`@plenary/nuxt`](packages/nuxt) | Nuxt glue: a module plus a server handler that turns webhooks into Nitro cache purges. |

## Develop

```sh
pnpm install
pnpm build       # tsup: ESM + CJS + .d.ts for every package
pnpm typecheck   # tsc --build across project references
pnpm test        # vitest
```

See [`.claude/building-js-sdk/PLAN.md`](../.claude/building-js-sdk/PLAN.md) for the full plan
and build order.
