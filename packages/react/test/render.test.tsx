import { describe, it, expect, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import type { PlenaryDocument } from "@plenary/core";
import {
  PlenaryNotFoundError,
  type MediaDetail,
  type PlenaryClient,
} from "@plenary/client";
import {
  renderDocument,
  renderDocumentSync,
  register,
  registerTheme,
  type RenderContext,
  type SlotProps,
} from "../src/index.js";

async function html(
  document: PlenaryDocument,
  ctx: RenderContext = {},
): Promise<string> {
  return renderToStaticMarkup(
    (await renderDocument(document, ctx)) as ReactNode,
  );
}

describe("renderDocument — built-ins", () => {
  it("renders the 3-column Section example (Section > Box > Text per column)", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "sec",
          component: "section",
          props: { columns: 3 },
          slots: {
            "0": [
              {
                id: "t0",
                component: "text",
                props: { content: "One", as: "h2" },
              },
            ],
            "1": [
              {
                id: "t1",
                component: "text",
                props: { content: "Two", as: "h2" },
              },
            ],
            "2": [
              {
                id: "t2",
                component: "text",
                props: { content: "Three", as: "h2" },
              },
            ],
          },
        },
      ],
    };
    const out = await html(doc);
    expect(out).toContain('data-plenary-columns="3"');
    expect((out.match(/data-plenary-column=/g) ?? []).length).toBe(3);
    expect(out).toContain("<h2>One</h2>");
    expect(out).toContain("<h2>Two</h2>");
    expect(out).toContain("<h2>Three</h2>");
  });

  it("renders a dev placeholder for an unknown component instead of crashing", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [{ id: "x", component: "NotRegistered", props: {} }],
    };
    const out = await html(doc);
    expect(out).toContain("Unknown component");
    expect(out).toContain("NotRegistered");
  });
});

describe("renderDocument — slot delivery", () => {
  it("delivers the default `children` slot and named slots to a custom component", async () => {
    function Card({ slots, children }: SlotProps & { children?: ReactNode }) {
      return (
        <article>
          <header>{slots?.header}</header>
          <section>{slots?.body}</section>
          <footer>{children}</footer>
        </article>
      );
    }
    register(Card, {
      key: "card",
      label: "Card",
      slots: [{ name: "header" }, { name: "body" }, { name: "children" }],
    });

    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "c",
          component: "card",
          props: {},
          slots: {
            header: [
              {
                id: "h",
                component: "text",
                props: { content: "Head", as: "span" },
              },
            ],
            body: [
              {
                id: "b",
                component: "text",
                props: { content: "Body", as: "span" },
              },
            ],
            children: [
              {
                id: "f",
                component: "text",
                props: { content: "Foot", as: "span" },
              },
            ],
          },
        },
      ],
    };
    const out = await html(doc);
    expect(out).toBe(
      "<article><header><span>Head</span></header>" +
        "<section><span>Body</span></section>" +
        "<footer><span>Foot</span></footer></article>",
    );
  });
});

describe("renderDocument — editor styles", () => {
  // The registry is a module singleton; put the theme back after each test.
  afterEach(() => registerTheme({}));

  const styledDoc: PlenaryDocument = {
    version: 1,
    root: [
      {
        id: "styled",
        component: "text",
        props: {
          content: "Hi",
          as: "p",
          style: { color: "red" },
          styleTablet: { color: "green" },
          styleMobile: { color: "blue" },
        },
      },
      { id: "plain", component: "text", props: { content: "Plain", as: "p" } },
    ],
  };

  it("emits one compiled sheet and wraps only the styled node", async () => {
    const out = await html(styledDoc);
    expect(out).toContain("<style data-plenary-styles=");
    expect(out).toContain(
      '[data-plenary-id="styled"] > * { color: red !important; }',
    );
    expect(out).toContain(
      '@media (max-width: 1024px) { [data-plenary-id="styled"] > * { color: green !important; } }',
    );
    expect(out).toContain(
      '@media (max-width: 640px) { [data-plenary-id="styled"] > * { color: blue !important; } }',
    );
    // The styled node gets the wrapper the selectors target; the plain one stays bare.
    expect(out).toContain('data-plenary-id="styled"');
    expect(out).not.toContain('data-plenary-id="plain"');
  });

  it("emits no sheet and no wrappers for an unstyled document", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "plain",
          component: "text",
          props: { content: "Plain", as: "p" },
        },
      ],
    };
    const out = await html(doc);
    expect(out).not.toContain("data-plenary-styles");
    expect(out).not.toContain("data-plenary-id");
  });

  it("renders a Text's rich content as HTML inside a div, ignoring `as`", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "rich",
          component: "text",
          props: {
            content: "<p>Hi <strong>there</strong></p><ul><li>one</li></ul>",
            as: "p",
          },
        },
      ],
    };
    const out = await html(doc);
    expect(out).toContain(
      '<div class="plenary-text--rich"><p>Hi <strong>there</strong></p><ul><li>one</li></ul></div>',
    );
  });

  it("keeps rendering plain Text content as the `as` element", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "plain",
          component: "text",
          props: { content: "1 < 2 & 3", as: "h2" },
        },
      ],
    };
    const out = await html(doc);
    expect(out).toContain("<h2>1 &lt; 2 &amp; 3</h2>");
  });

  it("does not deliver the style props to components", async () => {
    let seen: Record<string, unknown> | null = null;
    function Probe(props: Record<string, unknown>) {
      seen = props;
      return <div>probe</div>;
    }
    register(Probe, { key: "probe", label: "Probe" });
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "p1",
          component: "probe",
          props: {
            style: { color: "red" },
            styleTablet: { color: "green" },
            styleMobile: { color: "blue" },
            keep: "yes",
          },
        },
      ],
    };
    await html(doc);
    expect(seen).not.toBeNull();
    expect(seen!).not.toHaveProperty("style");
    expect(seen!).not.toHaveProperty("styleTablet");
    expect(seen!).not.toHaveProperty("styleMobile");
    expect(seen!.keep).toBe("yes");
  });

  it("compiles media blocks against the registered theme's cutoffs", async () => {
    registerTheme({ breakpoints: { tablet: 900, mobile: 480 } });
    const out = await html(styledDoc);
    expect(out).toContain("@media (max-width: 900px)");
    expect(out).toContain("@media (max-width: 480px)");
    expect(out).not.toContain("1024px");
  });
});

describe("renderDocument — media resolution", () => {
  const detail: MediaDetail = {
    media_id: "m1",
    media_type: "image",
    mime_type: "image/png",
    file_name: "p.png",
    label: "",
    description: "",
    original_url: "/media/m1/original.png",
    variants: { card: { status: "ready", url: "/media/m1/card.webp" } },
  };
  const client = { getMedia: async () => detail } as unknown as PlenaryClient;

  it("resolves a bare media_id on the built-in Image via the client", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "img",
          component: "image",
          props: { media: { media_id: "m1" }, alt: "Photo" },
        },
      ],
    };
    const out = await html(doc, { client });
    expect(out).toContain('src="/media/m1/original.png"');
    expect(out).toContain('alt="Photo"');
  });

  it("resolves media inside a list prop's items", async () => {
    function Logos({ logos }: { logos?: { name: string; logo?: { url?: string } }[] }) {
      return (
        <ul>
          {logos?.map((l) => (
            <li key={l.name}>{l.logo?.url ? <img src={l.logo.url} alt={l.name} /> : l.name}</li>
          ))}
        </ul>
      );
    }
    register(Logos, {
      key: "logos",
      label: "Logos",
      props: [
        {
          key: "logos",
          type: "list",
          fields: [
            { key: "name", type: "text" },
            { key: "logo", type: "image" },
          ],
        },
      ],
    });
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "l",
          component: "logos",
          props: { logos: [{ name: "Acme", logo: { media_id: "m1" } }, { name: "Plain" }] },
        },
      ],
    };
    const out = await html(doc, { client });
    expect(out).toContain('<img src="/media/m1/original.png" alt="Acme"/>');
    expect(out).toContain("<li>Plain</li>");
  });

  it("prefers the server-hydrated variant_url over the original", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "img",
          component: "image",
          props: {
            media: { media_id: "m1", variant_url: "/media/m1/abc123.webp" },
            width: 800,
          },
        },
      ],
    };
    expect(await html(doc, { client })).toContain(
      'src="/media/m1/abc123.webp"',
    );
  });

  it("falls back to the original when no variant_url is hydrated", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "img",
          component: "image",
          props: { media: { media_id: "m1" }, width: 800 },
        },
      ],
    };
    expect(await html(doc, { client })).toContain(
      'src="/media/m1/original.png"',
    );
  });

  it("renders no img when media cannot be resolved (no client)", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        { id: "img", component: "image", props: { media: { media_id: "m1" } } },
      ],
    };
    expect(await html(doc)).not.toContain("<img");
  });

  it("renders no img for a deleted asset, even with a hydrated variant_url", async () => {
    const gone = {
      getMedia: async () => {
        throw new PlenaryNotFoundError("media_not_found");
      },
    } as unknown as PlenaryClient;
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        {
          id: "img",
          component: "image",
          props: {
            media: { media_id: "gone", variant_url: "/media/gone/abc.webp" },
            width: 800,
          },
        },
      ],
    };
    expect(await html(doc, { client: gone })).not.toContain("<img");
  });
});

describe("editor placeholder for a media-less Image", () => {
  const doc: PlenaryDocument = {
    version: 1,
    root: [{ id: "img", component: "image", props: {} }],
  };

  it("shows on annotated (editor-preview) renders", () => {
    const out = renderToStaticMarkup(
      renderDocumentSync(doc, { annotate: true }) as ReactNode,
    );
    expect(out).toContain("data-plenary-image-placeholder");
  });

  it("renders nothing on published renders", async () => {
    const out = await html(doc);
    expect(out).not.toContain("data-plenary-image-placeholder");
    expect(out).not.toContain("<img");
  });
});

describe("editor placeholder for a deleted asset", () => {
  const doc: PlenaryDocument = {
    version: 1,
    root: [
      {
        id: "img",
        component: "image",
        props: { media: { media_id: "gone", missing: true } },
      },
    ],
  };

  it("shows the missing-asset placeholder, not the empty-state one", () => {
    const out = renderToStaticMarkup(
      renderDocumentSync(doc, { annotate: true }) as ReactNode,
    );
    expect(out).toContain("data-plenary-image-missing");
    expect(out).not.toContain("data-plenary-image-placeholder");
  });

  it("renders nothing on published renders", async () => {
    const out = await html(doc);
    expect(out).not.toContain("data-plenary-image-missing");
    expect(out).not.toContain("<img");
  });
});

describe("Video with a deleted asset", () => {
  const doc = (props: Record<string, unknown>): PlenaryDocument => ({
    version: 1,
    root: [{ id: "vid", component: "video", props }],
  });

  it("shows the missing-asset placeholder in the editor, not the empty-state one", () => {
    const out = renderToStaticMarkup(
      renderDocumentSync(doc({ media: { media_id: "gone", missing: true } }), {
        annotate: true,
      }) as ReactNode,
    );
    expect(out).toContain("data-plenary-video-missing");
    expect(out).not.toContain("data-plenary-video-placeholder");
  });

  it("renders nothing on published renders", async () => {
    const out = await html(doc({ media: { media_id: "gone", missing: true } }));
    expect(out).not.toContain("data-plenary-video-missing");
    expect(out).not.toContain("<video");
  });

  it("still plays with a deleted poster, just without one", () => {
    const out = renderToStaticMarkup(
      renderDocumentSync(
        doc({
          media: { media_id: "v1", url: "/media/v1/original.mp4" },
          poster: { media_id: "gone", missing: true },
        }),
        { annotate: true },
      ) as ReactNode,
    );
    expect(out).toContain('src="/media/v1/original.mp4"');
    expect(out).not.toContain("poster=");
    expect(out).not.toContain("data-plenary-video-missing");
  });
});

describe("empty built-in containers", () => {
  const doc: PlenaryDocument = {
    version: 1,
    root: [
      { id: "empty-box", component: "box", props: {}, slots: { children: [] } },
      { id: "bare-section", component: "section", props: {} },
      {
        id: "full-box",
        component: "box",
        props: {},
        slots: { children: [{ id: "t", component: "text", props: { content: "Hi" } }] },
      },
    ],
  };

  it("are marked with their kind on editor renders", () => {
    const out = renderToStaticMarkup(renderDocumentSync(doc, { annotate: true }) as ReactNode);
    expect(out).toContain('data-plenary-id="empty-box" data-plenary-empty="box"');
    expect(out).toContain('data-plenary-id="bare-section" data-plenary-empty="section"');
    expect(out).not.toMatch(/data-plenary-id="full-box" data-plenary-empty/);
  });

  it("are not marked on published renders", async () => {
    expect(await html(doc)).not.toContain("data-plenary-empty");
  });
});
