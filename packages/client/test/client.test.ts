import { describe, it, expect } from "vitest";
import {
  createClient,
  PlenaryNotFoundError,
  PlenaryValidationError,
  PlenaryForbiddenError,
  PlenaryGraphQLError,
  type ClientConfig,
} from "../src/index.js";

interface Capture {
  url: string;
  init: RequestInit;
}

/** A fetch stub that records the call and returns a canned response. */
function stubFetch(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): { fetch: typeof fetch; calls: Capture[] } {
  const calls: Capture[] = [];
  const impl = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    return new Response(body === null ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", ...headers },
    });
  }) as unknown as typeof globalThis.fetch;
  return { fetch: impl, calls };
}

function config(fetch: typeof globalThis.fetch): ClientConfig {
  return { baseUrl: "https://cms.example.com/", siteKey: "main", apiKey: "pk_test", locale: "en-us", fetch };
}

describe("createClient — requests", () => {
  it("builds the content URL, strips the trailing slash, and sends the API key header", async () => {
    const { fetch, calls } = stubFetch(200, { id: "e1", data: {} });
    await createClient(config(fetch)).getEntry("blog_post", "hello world");

    const { url, init } = calls[0]!;
    expect(url).toContain("https://cms.example.com/api/v1/content/blog_post/hello%20world?");
    expect(url).toContain("site_key=main");
    expect(url).toContain("locale=en-us");
    expect((init.headers as Record<string, string>)["X-API-KEY"]).toBe("pk_test");
  });

  it("surfaces X-Total-Count as total on a list", async () => {
    const { fetch } = stubFetch(200, [{ id: "e1", data: {} }], { "X-Total-Count": "42" });
    const result = await createClient(config(fetch)).listEntries("blog_post", { count: true });
    expect(result.items).toHaveLength(1);
    expect(result.total).toBe(42);
  });

  it("omits total when the server sends no count header", async () => {
    const { fetch } = stubFetch(200, []);
    const result = await createClient(config(fetch)).listEntries("blog_post");
    expect(result.total).toBeUndefined();
  });

  it("fetches media detail by id", async () => {
    const { fetch, calls } = stubFetch(200, { media_id: "m1", original_url: "/media/m1/o.png" });
    const media = await createClient(config(fetch)).getMedia("m1");
    expect(calls[0]!.url).toContain("/api/v1/media/m1");
    expect(media.original_url).toBe("/media/m1/o.png");
  });

  it("fetches a form definition by key without site or locale params", async () => {
    const definition = {
      key: "contact",
      name: "Contact",
      fields: [{ key: "email", name: "Email", type: "email", required: true }],
    };
    const { fetch, calls } = stubFetch(200, definition);
    const form = await createClient(config(fetch)).getForm("contact");

    expect(calls[0]!.url).toBe("https://cms.example.com/api/v1/forms/contact?");
    expect(form).toEqual(definition);
  });

  it("posts form entries to the entries endpoint with a data body and no locale", async () => {
    const { fetch, calls } = stubFetch(202, { ok: true, id: "sub_1" });
    const result = await createClient(config(fetch)).submitForm("contact", {
      email: "a@b.com",
    });

    const { url, init } = calls[0]!;
    expect(url).toContain("/api/v1/forms/contact/entries?");
    expect(url).toContain("site_key=main");
    expect(url).not.toContain("locale=");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ data: { email: "a@b.com" } });
    expect(result).toEqual({ ok: true, id: "sub_1" });
  });

  it("includes honeypot and time-trap keys as top-level siblings of data", async () => {
    const { fetch, calls } = stubFetch(202, { ok: true, id: "sub_2" });
    await createClient(config(fetch)).submitForm(
      "contact",
      { email: "a@b.com" },
      { website: "", ts: "tok.abc" },
    );

    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      data: { email: "a@b.com" },
      website: "",
      ts: "tok.abc",
    });
  });
});

describe("createClient — error mapping", () => {
  it("throws PlenaryNotFoundError on 404", async () => {
    const { fetch } = stubFetch(404, { error: { code: "entry_not_found" } });
    await expect(createClient(config(fetch)).getEntry("blog_post", "missing")).rejects.toMatchObject(
      { name: "PlenaryNotFoundError", status: 404, code: "entry_not_found" },
    );
    await expect(
      createClient(config(fetch)).getEntry("blog_post", "missing"),
    ).rejects.toBeInstanceOf(PlenaryNotFoundError);
  });

  it("throws PlenaryValidationError with vars on 400", async () => {
    const { fetch } = stubFetch(400, {
      error: { code: "entry_query_limit_exceeded", vars: { max: 500 } },
    });
    const err = await createClient(config(fetch))
      .listEntries("blog_post", { limit: 999 })
      .catch((e) => e);
    expect(err).toBeInstanceOf(PlenaryValidationError);
    expect(err.code).toBe("entry_query_limit_exceeded");
    expect(err.vars).toEqual({ max: 500 });
  });

  it("throws PlenaryForbiddenError on 403", async () => {
    const { fetch } = stubFetch(403, { error: { code: "forbidden" } });
    await expect(
      createClient(config(fetch)).getSingleton("home", { siteKey: "other" }),
    ).rejects.toBeInstanceOf(PlenaryForbiddenError);
  });
});

describe("createClient — graphql", () => {
  const query = "query Posts($locale: String, $limit: Int) { post(locale: $locale, limit: $limit) { items { slug } } }";

  it("posts the document with the site on the URL and fills a declared $locale from the config", async () => {
    const { fetch, calls } = stubFetch(200, { data: { post: { items: [{ slug: "hello" }] } } });
    const data = await createClient(config(fetch)).graphql<{ post: { items: { slug: string }[] } }>(query, { limit: 2 });

    const { url, init } = calls[0]!;
    expect(url).toBe("https://cms.example.com/api/v1/graphql?site_key=main");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["X-API-KEY"]).toBe("pk_test");
    expect(JSON.parse(String(init.body))).toEqual({ query, variables: { limit: 2, locale: "en-us" } });
    expect(data.post.items[0]?.slug).toBe("hello");
  });

  it("leaves the locale alone when the caller sets it or the document has no $locale", async () => {
    const { fetch, calls } = stubFetch(200, { data: {} });
    const client = createClient(config(fetch));
    await client.graphql(query, { locale: "fr" });
    await client.graphql("{ post { items { slug } } }");
    expect(JSON.parse(String(calls[0]!.init.body)).variables).toEqual({ locale: "fr" });
    expect(JSON.parse(String(calls[1]!.init.body)).variables).toEqual({});
  });

  it("sends operationName and the cache tags on the request", async () => {
    const { fetch, calls } = stubFetch(200, { data: {} });
    await createClient(config(fetch)).graphql(query, {}, { operationName: "Posts", tags: ["plenary:model:post"] });
    expect(JSON.parse(String(calls[0]!.init.body)).operationName).toBe("Posts");
    expect((calls[0]!.init as { next?: { tags: string[] } }).next).toEqual({ tags: ["plenary:model:post"] });
  });

  it("throws PlenaryGraphQLError carrying the errors and partial data of a 200", async () => {
    const { fetch } = stubFetch(200, {
      data: { post: null, page: { items: [] } },
      errors: [{ message: "entry_query_limit_exceeded", path: ["post"], extensions: { code: "entry_query_limit_exceeded", limit: 501, max: 500 } }],
    });
    const err = await createClient(config(fetch)).graphql(query).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlenaryGraphQLError);
    const g = err as PlenaryGraphQLError;
    expect(g.status).toBe(200);
    expect(g.code).toBe("entry_query_limit_exceeded");
    expect(g.vars).toEqual({ limit: 501, max: 500 });
    expect(g.data).toEqual({ post: null, page: { items: [] } });
    expect(g.errors).toHaveLength(1);
  });

  it("throws PlenaryGraphQLError with the status of a refused document", async () => {
    const { fetch } = stubFetch(400, { errors: [{ message: "Cannot query field", extensions: { code: "graphql_query_invalid" } }] });
    const err = await createClient(config(fetch)).graphql("{ nope }").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlenaryGraphQLError);
    expect((err as PlenaryGraphQLError).status).toBe(400);
    expect((err as PlenaryGraphQLError).code).toBe("graphql_query_invalid");
    expect((err as PlenaryGraphQLError).vars).toBeUndefined();
  });

  it("maps a request-level refusal through the REST envelope", async () => {
    const { fetch } = stubFetch(403, { error: { code: "permission_denied" } });
    const err = await createClient(config(fetch)).graphql("{ post { total } }").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PlenaryForbiddenError);
  });
});
