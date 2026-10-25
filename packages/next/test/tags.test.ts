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

  it("tags a single-entry read with the entry, not the model", async () => {
    const { fetch, calls } = capture();
    await createTaggedFetch(fetch)("https://cms.example.com/api/v1/content/blog-post/hello-world?locale=en");
    expect(calls[0]?.init?.next?.tags).toEqual([
      "plenary:model-entries:blog-post",
      "plenary:entry:hello-world",
    ]);
  });

  it("tags a list read pinned to one slug like a single-entry read", async () => {
    const { fetch, calls } = capture();
    const tagged = createTaggedFetch(fetch);
    await tagged("https://cms.example.com/api/v1/content/page?locale=en&where%3Apath=%2Fcompany&where%3Aslug=about");
    await tagged("https://cms.example.com/api/v1/content/page?where%3Aslug.%24eq=team");
    expect(calls[0]?.init?.next?.tags).toEqual(["plenary:model-entries:page", "plenary:entry:about"]);
    expect(calls[1]?.init?.next?.tags).toEqual(["plenary:model-entries:page", "plenary:entry:team"]);
  });

  it("tags a list read on several slugs with the model", async () => {
    const { fetch, calls } = capture();
    await createTaggedFetch(fetch)("https://cms.example.com/api/v1/content/page?where%3Aslug.%24in=a%2Cb");
    expect(calls[0]?.init?.next?.tags).toEqual(["plenary:model:page"]);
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
