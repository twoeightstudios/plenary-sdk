import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import type { PlenaryDocument } from "@plenary/core";
import type { MediaDetail, PlenaryClient } from "@plenary/client";
import { renderDocument, register, type RenderContext, type SlotProps } from "../src/index.js";

async function html(document: PlenaryDocument, ctx: RenderContext = {}): Promise<string> {
  return renderToStaticMarkup((await renderDocument(document, ctx)) as ReactNode);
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
            "0": [{ id: "t0", component: "text", props: { content: "One", as: "h2" } }],
            "1": [{ id: "t1", component: "text", props: { content: "Two", as: "h2" } }],
            "2": [{ id: "t2", component: "text", props: { content: "Three", as: "h2" } }],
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
            header: [{ id: "h", component: "text", props: { content: "Head", as: "span" } }],
            body: [{ id: "b", component: "text", props: { content: "Body", as: "span" } }],
            children: [{ id: "f", component: "text", props: { content: "Foot", as: "span" } }],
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

describe("renderDocument — media resolution", () => {
  const detail: MediaDetail = {
    media_id: "m1",
    media_type: "image",
    mime_type: "image/png",
    file_name: "p.png",
    caption: "",
    description: "",
    original_url: "/media/m1/original.png",
    variants: { card: { status: "ready", url: "/media/m1/card.webp" } },
  };
  const client = { getMedia: async () => detail } as unknown as PlenaryClient;

  it("resolves a bare media_id on the built-in Image via the client", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [{ id: "img", component: "image", props: { media: { media_id: "m1" }, alt: "Photo" } }],
    };
    const out = await html(doc, { client });
    expect(out).toContain('src="/media/m1/original.png"');
    expect(out).toContain('alt="Photo"');
  });

  it("selects a named variant URL", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [
        { id: "img", component: "image", props: { media: { media_id: "m1" }, variant: "card" } },
      ],
    };
    expect(await html(doc, { client })).toContain('src="/media/m1/card.webp"');
  });

  it("renders no img when media cannot be resolved (no client)", async () => {
    const doc: PlenaryDocument = {
      version: 1,
      root: [{ id: "img", component: "image", props: { media: { media_id: "m1" } } }],
    };
    expect(await html(doc)).not.toContain("<img");
  });
});
