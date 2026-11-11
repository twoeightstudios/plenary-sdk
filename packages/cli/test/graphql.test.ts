import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { stubFetch, testIo } from "./helpers.js";

const env = { PLENARY_BASE_URL: "https://cms.example.com", PLENARY_CLI_API_KEY: "pln_prv_k", PLENARY_SITE_KEY: "main", PLENARY_LOCALE: "en-us" };
const query = "query Posts($locale: String, $limit: Int) { post(locale: $locale, limit: $limit) { items { slug } } }";

describe("plenary graphql", () => {
  it("posts the document with the variables and prints the data", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: { data: { post: { items: [{ slug: "hello" }] } } } }]);
    const io = testIo({ fetch, env });
    const code = await run(["graphql", query, "--var", "limit=3", "--var", "tag=news", "--operation", "Posts"], io);
    expect(code).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/graphql?site_key=main");
    expect(calls[0]?.init.method).toBe("POST");
    expect((calls[0]?.init.headers as Record<string, string>)["X-API-KEY"]).toBe("pln_prv_k");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      query,
      variables: { limit: 3, tag: "news", locale: "en-us" },
      operationName: "Posts",
    });
    expect(JSON.parse(io.out())).toEqual({ data: { post: { items: [{ slug: "hello" }] } } });
  });

  it("reads the document from a file and the variables from --variables", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "plenary-gql-"));
    try {
      writeFileSync(path.join(dir, "q.graphql"), "{ post { total } }");
      const { fetch, calls } = stubFetch([{ status: 200, body: { data: { post: { total: 1 } } } }]);
      const io = testIo({ fetch, env });
      expect(await run(["graphql", `@${path.join(dir, "q.graphql")}`, "--variables", '{"limit":5}', "--var", "limit=7"], io)).toBe(0);
      const body = JSON.parse(String(calls[0]?.init.body));
      expect(body.query).toBe("{ post { total } }");
      expect(body.variables).toEqual({ limit: 7 });
      expect(body.operationName).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("looks up the site's default locale when none is configured", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: [{ key: "main", default_locale: "de" }] },
      { status: 200, body: { data: {} } },
    ]);
    const { PLENARY_LOCALE: _l, ...noLocale } = env;
    const io = testIo({ fetch, env: noLocale });
    expect(await run(["graphql", query], io)).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/sites");
    expect(JSON.parse(String(calls[1]?.init.body)).variables).toEqual({ locale: "de" });
  });

  it("prints the errors beside the data and exits 1 when a field failed", async () => {
    const body = {
      data: { post: null },
      errors: [{ message: "entry_query_limit_exceeded", path: ["post"], extensions: { code: "entry_query_limit_exceeded", limit: 501, max: 500 } }],
    };
    const { fetch } = stubFetch([{ status: 200, body }]);
    const io = testIo({ fetch, env });
    expect(await run(["graphql", query], io)).toBe(1);
    expect(JSON.parse(io.out())).toEqual(body);
    expect(io.err()).toContain("entry_query_limit_exceeded");
  });

  it("exits 1 with the code of a refused document", async () => {
    const { fetch } = stubFetch([{ status: 400, body: { errors: [{ message: "Cannot query field", extensions: { code: "graphql_query_invalid" } }] } }]);
    const io = testIo({ fetch, env });
    expect(await run(["graphql", "{ nope }"], io)).toBe(1);
    expect(io.err()).toContain("graphql_query_invalid");
  });

  it("needs a site key and a credential", async () => {
    const { PLENARY_SITE_KEY: _s, ...noSite } = env;
    expect(await run(["graphql", query], testIo({ env: noSite }))).toBe(2);
    const { PLENARY_CLI_API_KEY: _k, ...noKey } = env;
    expect(await run(["graphql", query], testIo({ env: noKey }))).toBe(2);
  });
});

describe("plenary graphql schema", () => {
  it("prints the SDL for the configured site", async () => {
    const sdl = "type Query {\n  post: PostList\n}\n";
    const { fetch, calls } = stubFetch([{ status: 200, text: sdl, headers: { "Content-Type": "text/plain; charset=utf-8" } }]);
    const io = testIo({ fetch, env });
    expect(await run(["graphql", "schema"], io)).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/graphql/schema?site_key=main");
    expect(calls[0]?.init.method).toBe("GET");
    expect(io.out()).toBe(sdl);
  });

  it("exits 1 with the code when the site is refused", async () => {
    const { fetch } = stubFetch([{ status: 403, body: { error: { code: "permission_denied" } } }]);
    const io = testIo({ fetch, env });
    expect(await run(["graphql", "schema"], io)).toBe(1);
    expect(io.err()).toContain("permission_denied");
  });
});
