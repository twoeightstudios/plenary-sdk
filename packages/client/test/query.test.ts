import { describe, it, expect } from "vitest";
import { buildReadParams, buildListParams, type QueryBase } from "../src/index.js";

const base: QueryBase = { siteKey: "main", locale: "en-us" };

/** Collect params as decoded [key, value] pairs, in order. */
function pairs(params: URLSearchParams): [string, string][] {
  return [...params.entries()];
}

describe("buildReadParams", () => {
  it("always sends site_key and locale", () => {
    const p = buildReadParams(base);
    expect(p.get("site_key")).toBe("main");
    expect(p.get("locale")).toBe("en-us");
  });

  it("lets a call override site and locale", () => {
    const p = buildReadParams(base, { siteKey: "eu", locale: "fr-ca" });
    expect(p.get("site_key")).toBe("eu");
    expect(p.get("locale")).toBe("fr-ca");
  });

  it("maps hydrate '*' and explicit field lists", () => {
    const p = buildReadParams(base, {
      hydrate: { "data.author": "*", "data.editor": ["id", "data.first_name"] },
    });
    expect(p.get("hydrate:data.author")).toBe("*");
    expect(p.get("hydrate:data.editor")).toBe("id,data.first_name");
  });

  it("joins include and rejects include+exclude together", () => {
    expect(buildReadParams(base, { include: ["id", "slug", "data.title"] }).get("include")).toBe(
      "id,slug,data.title",
    );
    expect(buildReadParams(base, { exclude: ["data.tags"] }).get("exclude")).toBe("data.tags");
    expect(() => buildReadParams(base, { include: ["id"], exclude: ["slug"] })).toThrow(
      /mutually exclusive/,
    );
  });
});

describe("buildListParams — where", () => {
  it("sends $under inside a condition object as an operator", () => {
    const p = buildListParams(base, { where: { path: { $under: "/blog" } } });
    expect(p.get("where:path.$under")).toBe("/blog");
    expect(p.has("where:path")).toBe(false);
  });

  it("sends $near as lat,lng,radius", () => {
    const p = buildListParams(base, {
      where: { "data.location": { $near: { lat: 39.7392, lng: -104.9903, radius: 25000 } } },
    });
    expect(p.get("where:data.location.$near")).toBe("39.7392,-104.9903,25000");
  });

  it("treats a bare value as $eq (server assumes it)", () => {
    const p = buildListParams(base, { where: { "data.status": "featured" } });
    expect(p.get("where:data.status")).toBe("featured");
  });

  it("maps comparison operators", () => {
    const p = buildListParams(base, {
      where: { "data.views": { $gte: 10, $lt: 100 } },
    });
    expect(p.get("where:data.views.$gte")).toBe("10");
    expect(p.get("where:data.views.$lt")).toBe("100");
  });

  it("joins $in / $nin arrays with commas", () => {
    const p = buildListParams(base, { where: { "data.tag": { $in: ["a", "b", "c"] } } });
    expect(p.get("where:data.tag.$in")).toBe("a,b,c");
  });

  it("stringifies $is_null as a boolean", () => {
    const p = buildListParams(base, { where: { "data.subtitle": { $is_null: true } } });
    expect(p.get("where:data.subtitle.$is_null")).toBe("true");
  });

  it("supports intrinsic (unprefixed) fields", () => {
    const p = buildListParams(base, { where: { slug: { $ilike: "hello%" } } });
    expect(p.get("where:slug.$ilike")).toBe("hello%");
  });
});

describe("buildListParams — filters, sort, pagination", () => {
  it("serializes a filter tree as JSON and drops where", () => {
    const p = buildListParams(base, {
      filters: { where: { $or: [{ "data.a": { $eq: 1 } }, { "data.b": { $eq: 2 } }] } },
    });
    expect(JSON.parse(p.get("filters")!)).toEqual({
      where: { $or: [{ "data.a": { $eq: 1 } }, { "data.b": { $eq: 2 } }] },
    });
    expect(p.has("where:data.a")).toBe(false);
  });

  it("rejects where and filters together", () => {
    expect(() =>
      buildListParams(base, {
        where: { "data.x": 1 },
        filters: { where: {} },
      }),
    ).toThrow(/mutually exclusive/);
  });

  it("preserves sort precedence (left-to-right)", () => {
    const p = buildListParams(base, { sort: { created_at: "desc", "data.title": "asc" } });
    const sorts = pairs(p).filter(([k]) => k.startsWith("sort:"));
    expect(sorts).toEqual([
      ["sort:created_at", "desc"],
      ["sort:data.title", "asc"],
    ]);
  });

  it("maps limit, offset, and count", () => {
    const p = buildListParams(base, { limit: 10, offset: 20, count: true });
    expect(p.get("limit")).toBe("10");
    expect(p.get("offset")).toBe("20");
    expect(p.get("count")).toBe("true");
  });

  it("omits count when false", () => {
    const p = buildListParams(base, { count: false });
    expect(p.has("count")).toBe(false);
  });
});
