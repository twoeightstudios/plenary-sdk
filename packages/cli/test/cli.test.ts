import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { stubFetch, testIo } from "./helpers.js";

const base = { PLENARY_BASE_URL: "https://cms.example.com", PLENARY_CLI_API_KEY: "pln_prv_k" };

describe("plenary api", () => {
  it("prints the JSON body and exits 0", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: [{ key: "post" }] }]);
    const io = testIo({ fetch, env: base });
    const code = await run(["api", "get", "models", "-q", "limit=5"], io);
    expect(code).toBe(0);
    expect(JSON.parse(io.out())).toEqual([{ key: "post" }]);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/models?limit=5");
    expect(calls[0]?.init.method).toBe("GET");
  });

  it("reads --data from stdin and sends it", async () => {
    const { fetch, calls } = stubFetch([{ status: 201, body: { id: "1" } }]);
    const io = testIo({ fetch, env: base, stdinText: '{"fields":{"title":"Hi"}}' });
    const code = await run(["api", "POST", "content/post", "-d", "-"], io);
    expect(code).toBe(0);
    expect(calls[0]?.init.body).toBe('{"fields":{"title":"Hi"}}');
  });

  it("prints the error body to stdout, the code to stderr, and exits 1", async () => {
    const { fetch } = stubFetch([{ status: 422, body: { error: { code: "invalid", vars: { field: "title" } } } }]);
    const io = testIo({ fetch, env: base });
    expect(await run(["api", "GET", "models/x"], io)).toBe(1);
    expect(JSON.parse(io.out()).error.code).toBe("invalid");
    expect(io.err()).toContain("plenary: invalid (HTTP 422)");
    expect(io.err()).toContain("field: title");
  });

  it("exits 2 on a bad method, invalid JSON, or a missing base URL", async () => {
    const io = testIo({ env: base });
    expect(await run(["api", "FETCH", "models"], io)).toBe(2);
    expect(io.err()).toContain('unsupported method "FETCH"');
    expect(await run(["api", "POST", "models", "-d", "{nope"], io)).toBe(2);
    expect(await run(["api", "GET", "models"], testIo())).toBe(2);
  });

  it("works without a key (the server decides)", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: { status: "ok" } }]);
    expect(await run(["api", "GET", "health"], testIo({ fetch, env: { PLENARY_BASE_URL: "https://x" } }))).toBe(0);
    expect((calls[0]?.init.headers as Record<string, string>)["X-API-KEY"]).toBeUndefined();
  });
});

describe("plenary status", () => {
  const health = { status: "ok", database: "ok", version: "0.10.18", edition: "on-prem" };

  it("names an API-key credential", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: health },
      { status: 200, body: { principal: "api_key", key_type: "private", name: "Deploy", grants: [{ key: "x" }], sites: [] } },
    ]);
    const io = testIo({ fetch, env: base });
    expect(await run(["status"], io)).toBe(0);
    expect(io.out()).toContain("Version    0.10.18 (on-prem)");
    expect(io.out()).toContain('Credential private API key "Deploy" (1 grant, instance-wide)');
    expect((calls[0]?.init.headers as Record<string, string>)["X-API-KEY"]).toBeUndefined();
  });

  it("reports a rejected credential and exits 1; --json carries both", async () => {
    const { fetch } = stubFetch([
      { status: 200, body: health },
      { status: 401, body: { error: { code: "api_key_invalid" } } },
      { status: 200, body: health },
      { status: 401, body: { error: { code: "api_key_invalid" } } },
    ]);
    const io = testIo({ fetch, env: base });
    expect(await run(["status"], io)).toBe(1);
    expect(io.out()).toContain("Credential rejected: api_key_invalid (HTTP 401)");

    const json = testIo({ fetch, env: base });
    expect(await run(["status", "--json"], json)).toBe(1);
    expect(JSON.parse(json.out())).toMatchObject({ health, credential: null, credential_error: { status: 401 } });
    expect(json.err()).toBe("");
  });
});

describe("plenary status on an older server", () => {
  it("treats a 403 from /auth/me as accepted-but-undescribed and exits 0", async () => {
    const { fetch } = stubFetch([
      { status: 200, body: { status: "ok", database: "ok", version: "0.10.18", edition: "cloud" } },
      { status: 403, body: { error: { code: "forbidden" } } },
    ]);
    const io = testIo({ fetch, env: base });
    expect(await run(["status"], io)).toBe(0);
    expect(io.out()).toContain("Credential API key accepted");
  });
});

describe("plenary init", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "plenary-cli-init-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("writes plenary.json from flags and env, without the key, and refuses to overwrite", async () => {
    const io = testIo({ cwd: dir, env: { PLENARY_SITE_KEY: "main", PLENARY_CLI_API_KEY: "secret" } });
    expect(await run(["init", "--base-url", "https://cms.example.com/", "--dir", "cms"], io)).toBe(0);
    const written = readFileSync(path.join(dir, "plenary.json"), "utf8");
    expect(JSON.parse(written)).toEqual({ baseUrl: "https://cms.example.com", siteKey: "main", locale: "en-us", metadataDir: "cms" });
    expect(written).not.toContain("secret");

    expect(await run(["init", "--base-url", "https://other"], io)).toBe(2);
    expect(io.err()).toContain("already exists");
    expect(await run(["init", "--base-url", "https://other", "--force"], io)).toBe(0);
    expect(JSON.parse(readFileSync(path.join(dir, "plenary.json"), "utf8")).baseUrl).toBe("https://other");
  });

  it("needs a base URL when there is no terminal to ask", async () => {
    const io = testIo({ cwd: dir });
    expect(await run(["init"], io)).toBe(2);
    expect(io.err()).toContain("a base URL is required");
  });
});

describe("usage", () => {
  it("--help exits 0 and an unknown command exits 2", async () => {
    const io = testIo();
    expect(await run(["--help"], io)).toBe(0);
    expect(io.out()).toContain("Usage: plenary");
    const bad = testIo();
    expect(await run(["frobnicate"], bad)).toBe(2);
  });
});
