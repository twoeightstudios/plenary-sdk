import { describe, it, expect, expectTypeOf } from "vitest";
import type {
  PlenaryDocument,
  PlenaryNode,
  ComponentRegistration,
  ManifestComponent,
  RenderMessage,
} from "../src/index.js";
import { PROTOCOL_VERSION } from "../src/index.js";

/**
 * The 3-column Section example from PLAN.md: a Section with `columns: 3`, a Box
 * in each column slot, each Box holding a Text node. Exercises nodes, props, and
 * index-keyed + default slots in one tree.
 */
const sampleDocument: PlenaryDocument = {
  version: 1,
  root: [
    {
      id: "n_section",
      component: "section",
      props: { columns: 3, gap: 16 },
      slots: {
        "0": [
          {
            id: "n_box0",
            component: "box",
            props: { className: "card" },
            slots: {
              children: [
                { id: "n_text0", component: "text", props: { content: "One", as: "h2" } },
              ],
            },
          },
        ],
        "1": [
          {
            id: "n_box1",
            component: "box",
            props: { className: "card" },
            slots: {
              children: [
                { id: "n_text1", component: "text", props: { content: "Two", as: "h2" } },
              ],
            },
          },
        ],
        "2": [
          {
            id: "n_box2",
            component: "box",
            props: { className: "card" },
            slots: {
              children: [
                { id: "n_text2", component: "text", props: { content: "Three", as: "h2" } },
              ],
            },
          },
        ],
      },
    },
  ],
};

/** Hero's custom registration from the design brief — a `list` of group props. */
const heroRegistration: ComponentRegistration = {
  key: "hero",
  label: "Hero Carousel",
  category: "Marketing",
  props: [
    {
      key: "slides",
      type: "list",
      required: true,
      fields: [
        { key: "heading", type: "text", required: true },
        { key: "image", type: "image" },
        { key: "cta", type: "url" },
      ],
    },
    { key: "autoplay", type: "boolean", defaultValue: true },
  ],
  slots: [{ name: "children", label: "Overlay" }],
};

describe("PlenaryDocument", () => {
  it("survives a JSON round-trip unchanged", () => {
    const restored = JSON.parse(JSON.stringify(sampleDocument)) as PlenaryDocument;
    expect(restored).toEqual(sampleDocument);
  });

  it("keeps node ids stable through serialization", () => {
    const restored = JSON.parse(JSON.stringify(sampleDocument)) as PlenaryDocument;
    const section = restored.root[0]!;
    expect(section.id).toBe("n_section");
    expect(section.slots?.["0"]?.[0]?.id).toBe("n_box0");
    expect(section.slots?.["0"]?.[0]?.slots?.children?.[0]?.id).toBe("n_text0");
  });

  it("carries the protocol version constant", () => {
    expect(PROTOCOL_VERSION).toBe(1);
  });
});

describe("type-level round-trip", () => {
  it("the sample document and registration satisfy their types", () => {
    // Compile-time assertions (checked by `tsc --noEmit`); trivially true at runtime.
    expectTypeOf(sampleDocument).toEqualTypeOf<PlenaryDocument>();
    expectTypeOf(sampleDocument.root).toEqualTypeOf<PlenaryNode[]>();
    expectTypeOf(heroRegistration).toEqualTypeOf<ComponentRegistration>();

    // A registration normalizes into a manifest component and rides a render message.
    const manifest: ManifestComponent = {
      name: heroRegistration.key,
      label: heroRegistration.label,
      props: heroRegistration.props ?? [],
      slots: heroRegistration.slots ?? [],
      category: heroRegistration.category,
    };
    const render: RenderMessage = {
      plenary: true,
      v: PROTOCOL_VERSION,
      type: "render",
      payload: { data: { body: sampleDocument }, locale: "en-us" },
    };
    expect(manifest.name).toBe("hero");
    expect(render.payload.data.body).toBe(sampleDocument);
  });
});
