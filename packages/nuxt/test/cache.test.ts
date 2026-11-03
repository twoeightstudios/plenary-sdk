import { describe, it, expect } from "vitest";
import { createStorage, prefixStorage } from "unstorage";
import { cacheKeyPathname, purgeCachedPaths } from "../src/runtime/server/cache.js";

/** A `useStorage("cache")` look-alike seeded with Nitro-shaped keys. */
async function cache(keys: string[]) {
  const root = createStorage();
  const store = prefixStorage(root, "cache");
  for (const key of keys) await store.setItem(key, { value: {} });
  return store;
}

describe("cacheKeyPathname", () => {
  it("strips non-word characters and cuts to 16, like Nitro", () => {
    expect(cacheKeyPathname("/news/hello-world")).toBe("newshelloworld");
    expect(cacheKeyPathname("/blog/2026/11/03/some-title")).toBe("blog20261103some");
    expect(cacheKeyPathname("/sitemap.xml")).toBe("sitemapxml");
  });

  it("files the root as index and ignores query and fragment", () => {
    expect(cacheKeyPathname("/")).toBe("index");
    expect(cacheKeyPathname("/about?utm=x#top")).toBe("about");
  });

  it("decodes percent-encoding before stripping", () => {
    expect(cacheKeyPathname("/caf%C3%A9")).toBe("caf");
    expect(cacheKeyPathname("/%E0%A4%A")).toBe("-");
  });
});

describe("purgeCachedPaths", () => {
  it("removes route-rule and cached-handler entries for the paths", async () => {
    const store = await cache([
      "nitro:routes:_:newshelloworld.abc123XYZ0.json",
      "nitro:handlers:_:newshelloworld.def456ABC1.json",
      "nitro:routes:_:newsother.ghi789DEF2.json",
      "nitro:routes:_:index.jkl012GHI3.json",
    ]);
    const purged = await purgeCachedPaths(store, ["/news/hello-world", "/"]);
    expect(purged).toBe(3);
    expect(await store.getKeys()).toEqual(["nitro:routes:_:newsother.ghi789DEF2.json"]);
  });

  it("removes every variant of a page: query strings, varied headers, HEAD", async () => {
    const store = await cache([
      "nitro:routes:_:about.aaaaaaaaaa.json",
      "nitro:routes:_:about.bbbbbbbbbb.json",
      "nitro:routes:_:about.cccccccccc:acceptlanguage.dddddddddd.json",
      "nitro:routes:_:about.eeeeeeeeee:HEAD.json",
      "nitro:routes:pages:about.ffffffffff.json",
    ]);
    expect(await purgeCachedPaths(store, ["/about"])).toBe(5);
    expect(await store.getKeys()).toEqual([]);
  });

  it("leaves other groups and unrelated pages alone", async () => {
    const store = await cache([
      "nitro:functions:getPost.about.json",
      "nitro:routes:_:aboutus.aaaaaaaaaa.json",
      "nitro:routes:_:about.bbbbbbbbbb.json",
    ]);
    expect(await purgeCachedPaths(store, ["/about"])).toBe(1);
    expect(await store.getKeys()).toEqual([
      "nitro:functions:getPost.about.json",
      "nitro:routes:_:aboutus.aaaaaaaaaa.json",
    ]);
  });

  it("does nothing for an empty path list", async () => {
    const store = await cache(["nitro:routes:_:index.aaaaaaaaaa.json"]);
    expect(await purgeCachedPaths(store, [])).toBe(0);
    expect(await store.getKeys()).toHaveLength(1);
  });
});
