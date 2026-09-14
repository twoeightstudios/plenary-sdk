import { describe, expect, it } from "vitest";
import { PlenaryNotFoundError } from "@plenary/client";
import { apiPath, request } from "../src/api/http.js";
import { resolveContext } from "../src/config.js";
import { stubFetch, testIo } from "./helpers.js";

function ctx(fetch: typeof globalThis.fetch, apiKey?: string) {
  return resolveContext({ baseUrl: "https://cms.example.com/", apiKey }, testIo({ fetch }));
}

describe("apiPath", () => {
  it("prefixes bare paths and keeps absolute ones", () => {
    expect(apiPath("models")).toBe("/api/v1/models");
    expect(apiPath("/api/v1/models")).toBe("/api/v1/models");
    expect(apiPath("/health")).toBe("/health");
  });
});

describe("request", () => {
  it("sends the key, the query and a JSON body", async () => {
    const { fetch, calls } = stubFetch([{ status: 201, body: { id: "1" } }]);
    const res = await request(ctx(fetch, "pln_prv_k"), "POST", "content/post", {
      query: { site_key: "main", skip: undefined },
      body: { fields: {} },
    });
    expect(res.status).toBe(201);
    expect(res.data).toEqual({ id: "1" });
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/content/post?site_key=main");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["X-API-KEY"]).toBe("pln_prv_k");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(calls[0]?.init.body).toBe('{"fields":{}}');
  });

  it("refuses to run without a key by default, and omits it when auth is none", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: {} }]);
    await expect(request(ctx(fetch), "GET", "models")).rejects.toThrow(/no credential/);
    await request(ctx(fetch), "GET", "/api/v1/health", { auth: "none" });
    expect((calls[0]?.init.headers as Record<string, string>)["X-API-KEY"]).toBeUndefined();
  });

  it("maps a non-2xx response to a PlenaryError unless allowed", async () => {
    const { fetch } = stubFetch([
      { status: 404, body: { error: { code: "not_found" } } },
      { status: 404, body: { error: { code: "not_found" } } },
    ]);
    await expect(request(ctx(fetch, "k"), "GET", "models/x")).rejects.toBeInstanceOf(PlenaryNotFoundError);
    const res = await request(ctx(fetch, "k"), "GET", "models/x", { allowError: true });
    expect(res.ok).toBe(false);
    expect(res.data).toEqual({ error: { code: "not_found" } });
  });

  it("returns text for non-JSON bodies and null for 204", async () => {
    const { fetch } = stubFetch([
      { status: 200, text: "key: post\n", headers: { "Content-Type": "application/yaml" } },
      { status: 204 },
    ]);
    expect((await request(ctx(fetch, "k"), "GET", "models/x/yaml")).data).toBe("key: post\n");
    expect((await request(ctx(fetch, "k"), "DELETE", "content/x")).data).toBeNull();
  });
});
