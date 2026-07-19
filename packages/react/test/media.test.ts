import { describe, it, expect } from "vitest";
import type { MediaDetail, PlenaryClient } from "@plenary/client";
import { toResolvedMedia, resolveMedia } from "../src/index.js";

const detail: MediaDetail = {
  media_id: "m1",
  media_type: "image",
  mime_type: "image/png",
  file_name: "photo.png",
  caption: "A caption",
  description: "A description",
  original_url: "/media/m1/original.png",
  width: 800,
  height: 600,
  variants: {
    card: { status: "ready", url: "/media/m1/card.webp" },
    hero: { status: "processing" },
  },
};

describe("toResolvedMedia", () => {
  it("passes through a value that already carries a url", () => {
    const r = toResolvedMedia({ url: "/x.png", alt: "X", variants: { thumb: "/t.png" } });
    expect(r).toEqual({
      media_id: undefined,
      url: "/x.png",
      alt: "X",
      variants: { thumb: "/t.png" },
      caption: undefined,
      width: undefined,
      height: undefined,
    });
  });

  it("merges a media_id value with its fetched detail (only ready variants)", () => {
    const r = toResolvedMedia({ media_id: "m1", alt: "Override" }, detail);
    expect(r).toMatchObject({
      media_id: "m1",
      url: "/media/m1/original.png",
      alt: "Override",
      variants: { card: "/media/m1/card.webp" }, // 'hero' still processing → omitted
      width: 800,
      height: 600,
    });
  });

  it("falls back to the media caption for alt", () => {
    expect(toResolvedMedia({ media_id: "m1" }, detail)?.alt).toBe("A caption");
  });

  it("yields an unresolved value (empty url) with no detail", () => {
    expect(toResolvedMedia({ media_id: "m1", alt: "A" })).toEqual({
      media_id: "m1",
      url: "",
      alt: "A",
      variants: {},
      caption: undefined,
    });
  });

  it("resolves null/empty to null", () => {
    expect(toResolvedMedia(null)).toBeNull();
    expect(toResolvedMedia({})).toBeNull();
  });
});

describe("resolveMedia", () => {
  const client = { getMedia: async (id: string) => ({ ...detail, media_id: id }) } as unknown as PlenaryClient;

  it("fetches detail for a bare media_id via the client", async () => {
    const r = await resolveMedia({ media_id: "m1", alt: "Hi" }, client);
    expect(r?.url).toBe("/media/m1/original.png");
    expect(r?.alt).toBe("Hi");
  });

  it("degrades to an unresolved value when the client throws (e.g. public key)", async () => {
    const failing = {
      getMedia: async () => {
        throw new Error("403");
      },
    } as unknown as PlenaryClient;
    const r = await resolveMedia({ media_id: "m1", alt: "Hi" }, failing);
    expect(r).toEqual({ media_id: "m1", url: "", alt: "Hi", variants: {}, caption: undefined });
  });

  it("does not fetch when no client is given", async () => {
    const r = await resolveMedia({ media_id: "m1" });
    expect(r?.url).toBe("");
  });
});
