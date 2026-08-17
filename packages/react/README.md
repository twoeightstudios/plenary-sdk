# @plenary/react

The React renderer for Plenary's page builder: render an entry's `blocks`
component tree, register your own components so editors can use them, and
embed the live-preview bridge that lets the Plenary console edit your site
in place.

```sh
npm install @plenary/react @plenary/client
```

ESM-only; React 18 or 19.

## Rendering a page

`PlenaryPage` is an async server component that renders a `PlenaryDocument` —
the JSON DOM stored in an entry's `blocks` field:

```tsx
import { createClient } from "@plenary/client";
import { PlenaryPage } from "@plenary/react";

const plenary = createClient({
  baseUrl: process.env.PLENARY_URL!,
  siteKey: "main",
  apiKey: process.env.PLENARY_API_KEY!,
  locale: "en",
});

export default async function Page({ params }) {
  const entry = await plenary.getEntry("page", params.slug);
  return <PlenaryPage document={entry.data.blocks} client={plenary} />;
}
```

The built-in components — `Box`, `Section`, `Text`, `Image`, `Video`, `Form` —
cover layout, media (with server-generated variants and focal-point crops),
and form rendering out of the box. Pass a `client` so media and form props
resolve; interactive pieces (form submission) need your tree wrapped in a
`PlenaryProvider`:

```tsx
import { PlenaryProvider } from "@plenary/react";

<PlenaryProvider client={plenary}>{children}</PlenaryProvider>
```

## Registering your own components

Editors can only place components the site registers. Registration pairs a
React component with the metadata the console's page builder needs — prop
definitions, named slots, style panels:

```tsx
import { register } from "@plenary/react";

function Hero({ heading, children }) {
  return (
    <header>
      <h1>{heading}</h1>
      {children}
    </header>
  );
}

register(Hero, {
  key: "hero",
  label: "Hero",
  props: [{ key: "heading", type: "text" }],
  slots: [{ name: "children", label: "Content" }],
});
```

`registerTheme` declares the site's design tokens so the console's style
editor offers them alongside raw CSS.

## Live preview

`PlenaryBridge` (from `@plenary/react/bridge`) turns a page into a live
preview surface for the console: rendered inside the page builder's iframe,
it receives draft edits over postMessage and re-renders in place, reporting
the registered component manifest back to the editor.

```tsx
import { PlenaryBridge } from "@plenary/react/bridge";

<PlenaryBridge
  region="blocks"
  editorOrigins={["https://cms.example.com", "http://localhost:*"]}
/>
```

Only messages from `editorOrigins` are honored — exact origins,
`https://*.example.com` subdomain patterns, or `http://localhost:*` port
patterns; everything else is ignored.

Full documentation at [docs.plenarycms.com](https://docs.plenarycms.com).
