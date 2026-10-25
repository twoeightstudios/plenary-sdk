import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));

import { revalidatePath, revalidateTag } from "next/cache";
import { createRevalidateHandler } from "../src/index.js";

const SECRET = "s3cret";

function deliver(body: Record<string, unknown>, secret = SECRET): Request {
  return new Request("https://site.example.com/api/revalidate", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-plenary-secret": secret },
    body: JSON.stringify(body),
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

beforeEach(() => {
  vi.mocked(revalidatePath).mockClear();
  vi.mocked(revalidateTag).mockClear();
});

describe("createRevalidateHandler", () => {
  it("revalidates folder path + slug by default", async () => {
    const handler = createRevalidateHandler({ secret: SECRET });
    const res = await handler(deliver(entryEvent()));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ revalidated: true, paths: ["/news/hello-world"] });
    expect(revalidatePath).toHaveBeenCalledWith("/news/hello-world");
  });

  it("joins a root-folder entry as /slug", async () => {
    const handler = createRevalidateHandler({ secret: SECRET });
    const body = entryEvent({ entry: { id: "e1", slug: "about", path: "/" } });
    const res = await handler(deliver(body));
    expect(await res.json()).toMatchObject({ paths: ["/about"] });
  });

  it("revalidates a root-folder home entry as /", async () => {
    const handler = createRevalidateHandler({ secret: SECRET });
    const root = await handler(deliver(entryEvent({ entry: { id: "e1", slug: "home", path: "/" } })));
    expect(await root.json()).toMatchObject({ paths: ["/"] });
    const nested = await handler(deliver(entryEvent({ entry: { id: "e2", slug: "home", path: "/docs" } })));
    expect(await nested.json()).toMatchObject({ paths: ["/docs/home"] });
  });

  it("skips slugless entries (singletons) when unmapped", async () => {
    const handler = createRevalidateHandler({ secret: SECRET });
    const body = entryEvent({ entry: { id: "e1" }, model: { id: "m2", key: "global-settings" } });
    const res = await handler(deliver(body));
    expect(await res.json()).toMatchObject({ revalidated: true, paths: [] });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("a paths mapping replaces the default", async () => {
    const handler = createRevalidateHandler({
      secret: SECRET,
      paths: {
        "blog-post": ({ entry }) => ["/blog", `/blog/${entry.slug}`],
        "global-settings": "/",
      },
    });
    const res = await handler(deliver(entryEvent()));
    expect(await res.json()).toMatchObject({ paths: ["/blog", "/blog/hello-world"] });
    expect(revalidatePath).toHaveBeenCalledTimes(2);
  });

  it("filters on the events option", async () => {
    const handler = createRevalidateHandler({ secret: SECRET, events: ["entry.published"] });
    const res = await handler(deliver(entryEvent({ event: "entry.updated" })));
    expect(await res.json()).toMatchObject({ revalidated: false, ignored: "entry.updated" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("revalidates cache tags when enabled", async () => {
    const handler = createRevalidateHandler({ secret: SECRET, tags: true });
    await handler(deliver(entryEvent()));
    expect(revalidateTag).toHaveBeenCalledWith("plenary:model:blog-post");
    expect(revalidateTag).toHaveBeenCalledWith("plenary:entry:e1");
    expect(revalidateTag).toHaveBeenCalledWith("plenary:entry:hello-world");
  });

  it("revalidates single-entry reads of the model only when a slug or folder changes", async () => {
    const handler = createRevalidateHandler({ secret: SECRET, tags: true });
    await handler(deliver(entryEvent()));
    expect(revalidateTag).not.toHaveBeenCalledWith("plenary:model-entries:blog-post");

    // The page at the old URL was cached under the old slug, which the payload no longer names.
    await handler(deliver(entryEvent({ event: "entry.updated", changed: ["slug"] })));
    await handler(deliver(entryEvent({ event: "entry.updated", changed: ["path", "folder_id"] })));
    expect(vi.mocked(revalidateTag).mock.calls.filter(([t]) => t === "plenary:model-entries:blog-post")).toHaveLength(2);
  });

  it("dry-runs webhook.test without touching the cache", async () => {
    const handler = createRevalidateHandler({ secret: SECRET });
    const res = await handler(deliver(entryEvent({ event: "webhook.test" })));
    expect(await res.json()).toMatchObject({ test: true, paths: ["/news/hello-world"] });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("ignores form payloads", async () => {
    const handler = createRevalidateHandler({ secret: SECRET });
    const res = await handler(
      deliver({
        event: "form.submitted",
        delivery_id: "d2",
        occurred_at: "2026-07-30T18:22:41Z",
        webhook: { id: "w1" },
        form: { id: "f1", key: "contact" },
        form_entry: { id: "fe1" },
      }),
    );
    expect(await res.json()).toMatchObject({ revalidated: false, ignored: "form.submitted" });
  });

  it("answers 401 to a bad secret so the delivery fails fast", async () => {
    const handler = createRevalidateHandler({ secret: SECRET });
    const res = await handler(deliver(entryEvent(), "wrong"));
    expect(res.status).toBe(401);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("answers 500 and revalidates nothing when no secret is configured", async () => {
    const handler = createRevalidateHandler({ secret: process.env.PLENARY_UNSET_SECRET! });
    const res = await handler(deliver(entryEvent(), ""));
    expect(res.status).toBe(500);
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(revalidateTag).not.toHaveBeenCalled();
  });
});
