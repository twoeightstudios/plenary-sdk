import { describe, it, expect } from "vitest";
import { createTaggedFetch } from "../src/index.js";

interface NextRequestInit extends RequestInit {
  next?: { tags?: string[] };
}

function capture(): { fetch: typeof fetch; calls: { url: string; init?: NextRequestInit }[] } {
  const calls: { url: string; init?: NextRequestInit }[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response("{}");
  }) as unknown as typeof fetch;
  return { fetch: impl, calls };
}

describe("createTaggedFetch", () => {
  it("tags a list read with the model", async () => {
    const { fetch, calls } = capture();
    await createTaggedFetch(fetch)("https://cms.example.com/api/v1/content/blog-post?locale=en");
    expect(calls[0]?.init?.next?.tags).toEqual(["plenary:model:blog-post"]);
  });

  it("tags a single-entry read with model and entry", async () => {
    const { fetch, calls } = capture();
    await createTaggedFetch(fetch)("https://cms.example.com/api/v1/content/blog-post/hello-world?locale=en");
    expect(calls[0]?.init?.next?.tags).toEqual([
      "plenary:model:blog-post",
      "plenary:entry:hello-world",
    ]);
  });

  it("keeps caller-provided tags and other init fields", async () => {
    const { fetch, calls } = capture();
    await createTaggedFetch(fetch)("https://cms.example.com/api/v1/content/blog-post", {
      headers: { "X-API-KEY": "pk" },
      next: { tags: ["mine"] },
    } as RequestInit);
    expect(calls[0]?.init?.next?.tags).toEqual(["mine", "plenary:model:blog-post"]);
    expect(new Headers(calls[0]?.init?.headers).get("X-API-KEY")).toBe("pk");
  });

  it("leaves non-content and non-GET requests untouched", async () => {
    const { fetch, calls } = capture();
    const tagged = createTaggedFetch(fetch);
    await tagged("https://cms.example.com/api/v1/media/abc");
    await tagged("https://cms.example.com/api/v1/forms/contact/submissions", { method: "POST" });
    expect(calls[0]?.init?.next).toBeUndefined();
    expect(calls[1]?.init?.next).toBeUndefined();
  });
});
