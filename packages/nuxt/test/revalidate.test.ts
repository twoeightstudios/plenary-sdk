import { describe, it, expect, beforeEach, vi } from "vitest";
import { createApp, toWebHandler } from "h3";
import { createStorage, prefixStorage } from "unstorage";

const cache = prefixStorage(createStorage(), "cache");
vi.mock("nitropack/runtime", () => ({
  useStorage: (base: string) => {
    if (base !== "cache") throw new Error(`unexpected storage base ${base}`);
    return cache;
  },
}));

import { createRevalidateHandler } from "../src/runtime/server/index.js";

const SECRET = "s3cret";

function serve(handler: ReturnType<typeof createRevalidateHandler>) {
  const app = createApp();
  app.use("/api/revalidate", handler);
  return toWebHandler(app);
}

function deliver(body: Record<string, unknown>, secret = SECRET, method = "POST"): Request {
  return new Request("https://site.example.com/api/revalidate", {
    method,
    headers: { "Content-Type": "application/json", "x-plenary-secret": secret },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
}

function entryEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    event: "entry.published",
    delivery_id: "d1",
    occurred_at: "2026-07-30T18:22:41Z",
    webhook: { id: "w1", name: "Revalidate" },
    model: { id: "m1", key: "blog-post" },
    entry: { id: "e1", site_key: "main", slug: "hello-world", path: "/news", status: "published" },
    actor: { type: "user", id: "u1", label: "pat@example.com" },
    changed: ["data.title", "status"],
    ...overrides,
  };
}

beforeEach(async () => {
  await cache.clear();
  await cache.setItem("nitro:routes:_:newshelloworld.aaaaaaaaaa.json", { value: {} });
  await cache.setItem("nitro:routes:_:newshelloworld.bbbbbbbbbb.json", { value: {} });
  await cache.setItem("nitro:routes:_:news.cccccccccc.json", { value: {} });
  await cache.setItem("nitro:routes:_:index.dddddddddd.json", { value: {} });
});

describe("createRevalidateHandler", () => {
  it("purges the cached responses of folder path + slug by default", async () => {
    const res = await serve(createRevalidateHandler({ secret: SECRET }))(deliver(entryEvent()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ revalidated: true, paths: ["/news/hello-world"], purged: 2 });
    expect(await cache.getKeys()).toEqual([
      "nitro:routes:_:news.cccccccccc.json",
      "nitro:routes:_:index.dddddddddd.json",
    ]);
  });

  it("a paths mapping replaces the default", async () => {
    const handler = createRevalidateHandler({
      secret: SECRET,
      paths: { "blog-post": ({ entry }) => ["/news", `/news/${entry.slug}`], "global-settings": "/" },
    });
    const res = await serve(handler)(deliver(entryEvent()));
    expect(await res.json()).toEqual({ revalidated: true, paths: ["/news", "/news/hello-world"], purged: 3 });
    expect(await cache.getKeys()).toEqual(["nitro:routes:_:index.dddddddddd.json"]);
  });

  it("reports zero purged when nothing was cached for the path", async () => {
    const body = entryEvent({ entry: { id: "e1", slug: "about", path: "/" } });
    const res = await serve(createRevalidateHandler({ secret: SECRET }))(deliver(body));
    expect(await res.json()).toEqual({ revalidated: true, paths: ["/about"], purged: 0 });
    expect(await cache.getKeys()).toHaveLength(4);
  });

  it("filters on the events option", async () => {
    const handler = createRevalidateHandler({ secret: SECRET, events: ["entry.published"] });
    const res = await serve(handler)(deliver(entryEvent({ event: "entry.updated" })));
    expect(await res.json()).toEqual({ revalidated: false, ignored: "entry.updated" });
    expect(await cache.getKeys()).toHaveLength(4);
  });

  it("dry-runs webhook.test without touching the cache", async () => {
    const res = await serve(createRevalidateHandler({ secret: SECRET }))(
      deliver(entryEvent({ event: "webhook.test" })),
    );
    expect(await res.json()).toEqual({ test: true, paths: ["/news/hello-world"] });
    expect(await cache.getKeys()).toHaveLength(4);
  });

  it("ignores form payloads", async () => {
    const res = await serve(createRevalidateHandler({ secret: SECRET }))(
      deliver({
        event: "form.submitted",
        delivery_id: "d2",
        occurred_at: "2026-07-30T18:22:41Z",
        webhook: { id: "w1" },
        form: { id: "f1", key: "contact" },
        form_entry: { id: "fe1" },
      }),
    );
    expect(await res.json()).toEqual({ revalidated: false, ignored: "form.submitted" });
  });

  it("answers 401 to a bad secret, 405 to a GET, and 400 to a non-webhook body", async () => {
    const handle = serve(createRevalidateHandler({ secret: SECRET }));
    expect((await handle(deliver(entryEvent(), "wrong"))).status).toBe(401);
    expect((await handle(deliver(entryEvent(), SECRET, "GET"))).status).toBe(405);
    const bad = await handle(deliver({ hello: "world" }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ message: "Not a Plenary webhook payload" });
    expect(await cache.getKeys()).toHaveLength(4);
  });

  it("reads the secret from the query when the header is absent", async () => {
    const req = new Request("https://site.example.com/api/revalidate?secret=s3cret", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(entryEvent()),
    });
    const res = await serve(createRevalidateHandler({ secret: SECRET }))(req);
    expect(res.status).toBe(200);
  });

  it("answers 500 and purges nothing when no secret is configured", async () => {
    const res = await serve(createRevalidateHandler({ secret: "" }))(deliver(entryEvent(), ""));
    expect(res.status).toBe(500);
    expect(await cache.getKeys()).toHaveLength(4);
  });
});
