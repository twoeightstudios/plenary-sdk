<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/plenary-lockup-reversed.png">
    <img src=".github/assets/plenary-lockup.png" alt="Plenary" width="360">
  </picture>
</p>

# Plenary JS SDK

The JavaScript SDK for Plenary, a hybrid CMS: fetch content, render page documents from
registered components, host the live-preview bridge the console's Page Builder drives, and
turn webhooks into cache revalidation. Six packages, published to npm and versioned together.

## Packages

| Package | Role | Depends on |
|---|---|---|
| [`@plenary/core`](packages/core) | Types + pure runtime shared by everything: the document model, the preview protocol, the style compiler, origin matching. Zero dependencies. | — |
| [`@plenary/client`](packages/client) | Framework-free API client: content reads, form reads/submits, media lookup, webhook parsing. | core |
| [`@plenary/react`](packages/react) | Component registration, the document renderer, the built-in blocks, and the preview bridge. | core, client (peer: react 18/19) |
| [`@plenary/next`](packages/next) | Next.js glue: webhook → cache revalidation handlers (App + Pages Router) and cache-tagged fetch. | client (peer: next 14–16) |
| [`@plenary/nuxt`](packages/nuxt) | Nuxt glue: a module plus a server handler that turns webhooks into Nitro cache purges. | client, @nuxt/kit, h3 (Nuxt 4) |
| [`@plenary/cli`](packages/cli) | The `plenary` command: metadata sync, content automation, and a raw `api` escape hatch over the HTTP API. | client |

Each package's README covers its API.

## Develop

```sh
pnpm install
pnpm build       # tsup: ESM + .d.ts for every package (core, client, next also ship CJS)
pnpm typecheck   # builds, then tsc --noEmit in every package
pnpm test        # builds, then vitest in every package
```

The packages resolve each other through their built `dist/` output, so a package's own
`pnpm test` or `pnpm typecheck` needs a root `pnpm build` first.

## Release

Every package carries the same version, and pnpm turns the `workspace:*` links into exact
pins on publish, so they must always move together.

Releases run from GitHub: **Actions → Release → Run workflow**, then pick bugfix, minor, or
major. The workflow bumps every package, tests, pushes a `Release vX.Y.Z` commit and tag,
publishes to npm through trusted publishing (with provenance), and creates the GitHub Release.
If publishing fails, "Re-run failed jobs" retries it without bumping again.

To release by hand instead:

```sh
make sdk-version-bump          # asks bugfix / minor / major (or BUMP=minor), writes every package.json
make sdk-publish DRY_RUN=1     # install, typecheck, test, build, and show what would ship
make sdk-publish               # the same, then publish every package (needs `npm login`)
```

## License

MIT
