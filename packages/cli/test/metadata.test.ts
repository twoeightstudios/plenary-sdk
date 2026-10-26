import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { filterKinds, isTreePath, parseKinds, readTree, writeTree } from "../src/metadata/dir.js";
import { formatPlan } from "../src/metadata/plan.js";
import { stubFetch, testIo } from "./helpers.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "plenary-cli-meta-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const env = { PLENARY_BASE_URL: "https://cms.example.com", PLENARY_CLI_API_KEY: "pln_prv_k" };

function seed(files: Record<string, string>) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
}

describe("tree", () => {
  it("reads only the managed directories' *.yaml, one level deep, sorted", () => {
    seed({
      "models/b.yaml": "key: b\n",
      "models/a.yaml": "key: a\n",
      "models/notes.txt": "x",
      "forms/c.yaml": "key: c\n",
      "roles/r.yaml": "key: r\n",
      "models/deeper/d.yaml": "key: d\n",
    });
    expect(readTree(root).map((f) => f.path)).toEqual(["forms/c.yaml", "models/a.yaml", "models/b.yaml", "roles/r.yaml"]);
    expect(readTree(path.join(root, "missing"))).toEqual([]);
  });

  it("writes files, creates directories, and reports stale ones without deleting", () => {
    seed({ "models/old.yaml": "key: old\n", "models/keep.yaml": "stale content\n" });
    const res = writeTree(root, [
      { path: "models/keep.yaml", content: "key: keep\n" },
      { path: "forms/f.yaml", content: "key: f\n" },
      { path: "../escape.yaml", content: "nope" },
    ]);
    expect(res.written).toEqual(["forms/f.yaml", "models/keep.yaml"]);
    expect(res.stale).toEqual(["models/old.yaml"]);
    expect(readFileSync(path.join(root, "models/keep.yaml"), "utf8")).toBe("key: keep\n");
    expect(readFileSync(path.join(root, "models/old.yaml"), "utf8")).toBe("key: old\n");
  });

  it("isTreePath covers the four managed directories, one level deep", () => {
    expect(isTreePath("models/a.yaml")).toBe(true);
    expect(isTreePath("forms/a.yaml")).toBe(true);
    expect(isTreePath("roles/a.yaml")).toBe(true);
    expect(isTreePath("sites/a.yaml")).toBe(true);
    expect(isTreePath("templates/a.yaml")).toBe(false);
    expect(isTreePath("models/a.yml")).toBe(false);
    expect(isTreePath("models/x/a.yaml")).toBe(false);
    expect(isTreePath("a.yaml")).toBe(false);
  });

  it("parseKinds and filterKinds", () => {
    expect(parseKinds(undefined)).toEqual(["models", "forms", "roles", "sites"]);
    expect(parseKinds("all")).toEqual(["models", "forms", "roles", "sites"]);
    expect(parseKinds("roles, models,roles")).toEqual(["roles", "models"]);
    expect(() => parseKinds("users")).toThrow(/unknown kind "users"/);
    const files = [{ path: "models/a.yaml", content: "" }, { path: "roles/r.yaml", content: "" }];
    expect(filterKinds(files, ["roles"]).map((f) => f.path)).toEqual(["roles/r.yaml"]);
  });

  it("writeTree reports stale files only within the pulled kinds", () => {
    seed({ "models/old.yaml": "x", "roles/old.yaml": "x" });
    const res = writeTree(root, [{ path: "models/new.yaml", content: "key: new\n" }], ["models"]);
    expect(res.stale).toEqual(["models/old.yaml"]);
  });
});

describe("formatPlan", () => {
  const changes = [
    { key: "post", kind: "collection", action: "update" as const, detail: { fields_added: ["x"], fields_removed: [], fields_changed: ["title"], attributes_changed: true, transformers_changed: false } },
    { key: "contact", kind: "form", action: "create" as const },
    { key: "page", kind: "collection", action: "noop" as const },
  ];

  it("lists changes with detail and a plan summary; noops only when verbose", () => {
    const text = formatPlan({ applied: false, changes });
    expect(text).toContain("update    collection post  (+x ~title settings)");
    expect(text).toContain("create    form       contact");
    expect(text).not.toContain("unchanged  collection page");
    expect(text).toContain("Plan: 1 to create, 1 to update, 1 unchanged.");
    expect(formatPlan({ applied: true, changes }, true)).toContain("unchanged collection page");
    expect(formatPlan({ applied: true, changes })).toContain("Applied: 1 to create, 1 to update, 1 unchanged.");
  });

  it("says so when nothing changes", () => {
    expect(formatPlan({ applied: false, changes: [changes[2]!] })).toBe("No changes: 1 unchanged.");
  });

  it("puts deletes first and names skipped system entities", () => {
    const text = formatPlan({
      applied: false,
      changes: [
        { key: "editor", kind: "role", action: "update" },
        { key: "admin", kind: "role", action: "skip" },
        { key: "old", kind: "role", action: "delete" },
        { key: "main", kind: "site", action: "noop" },
      ],
    });
    const lines = text.split("\n");
    expect(lines[0]).toBe("delete    role       old");
    expect(text).toContain("skipped   role       admin  (system-owned)");
    expect(text).toContain("Plan: 0 to create, 1 to update, 1 to delete, 1 skipped, 1 unchanged.");
  });
});

describe("plenary metadata", () => {
  it("pull writes the server's files into the configured directory and reports stale ones", async () => {
    seed({ "plenary.json": JSON.stringify({ baseUrl: "https://cms.example.com", metadataDir: "cms" }), "cms/models/gone.yaml": "x" });
    const { fetch, calls } = stubFetch([{ status: 200, body: { files: [{ path: "models/post.yaml", content: "key: post\n" }] } }]);
    const io = testIo({ fetch, cwd: root, env: { PLENARY_CLI_API_KEY: "k" } });
    expect(await run(["metadata", "pull"], io)).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/metadata?only=models%2Cforms%2Csites");
    expect(readFileSync(path.join(root, "cms/models/post.yaml"), "utf8")).toBe("key: post\n");
    expect(io.out()).toContain(`wrote 1 file to ${path.join(root, "cms")}`);
    expect(io.out()).toContain("models/gone.yaml");
  });

  it("pull with an empty answer hints at the key's grants", async () => {
    const { fetch } = stubFetch([{ status: 200, body: { files: [] } }]);
    const io = testIo({ fetch, cwd: root, env });
    expect(await run(["metadata", "pull", "--dir", "tree"], io)).toBe(0);
    expect(io.out()).toContain("wrote 0 files");
    expect(io.err()).toContain("content:models:read");
  });

  it("diff previews; push previews then applies; --dry-run is diff; --only filters files", async () => {
    seed({ "tree/models/post.yaml": "key: post\n", "tree/forms/contact.yaml": "key: contact\n", "tree/sites/s.yaml": "key: s\n" });
    const result = { applied: false, changes: [{ key: "post", kind: "collection", action: "update" }] };
    const { fetch, calls } = stubFetch([
      { status: 200, body: result },
      { status: 200, body: result },
      { status: 200, body: { ...result, applied: true } },
      { status: 200, body: result },
      { status: 200, body: result },
    ]);
    const io = testIo({ fetch, cwd: root, env });
    expect(await run(["metadata", "diff", "--dir", "tree"], io)).toBe(0);
    expect(await run(["metadata", "push", "--dir", "tree"], io)).toBe(0);
    expect(await run(["metadata", "push", "--dir", "tree", "--dry-run"], io)).toBe(0);
    expect(await run(["metadata", "diff", "--dir", "tree", "--only", "models,forms"], io)).toBe(0);
    const bodies = calls.map((c) => JSON.parse(String(c.init.body)) as { files: { path: string }[]; apply: boolean; prune: boolean });
    expect(calls.every((c) => c.url === "https://cms.example.com/api/v1/metadata/import")).toBe(true);
    expect(bodies.map((b) => b.apply)).toEqual([false, false, true, false, false]);
    expect(bodies.every((b) => b.prune === false)).toBe(true);
    expect(bodies[0]?.files.map((f) => f.path)).toEqual(["forms/contact.yaml", "models/post.yaml", "sites/s.yaml"]);
    expect(bodies[4]?.files.map((f) => f.path)).toEqual(["forms/contact.yaml", "models/post.yaml"]);
    expect(io.out()).toContain("Plan: 0 to create, 1 to update");
    expect(io.out()).toContain("Applied: 0 to create, 1 to update");
  });

  it("push --prune shows the plan and asks before deleting; -y skips; no terminal exits 2", async () => {
    seed({ "tree/roles/keep.yaml": "key: keep\n" });
    const plan = { applied: false, site_key: "two", changes: [{ key: "two/keep", kind: "role", action: "noop" }, { key: "two/old", kind: "role", action: "delete" }] };
    const { fetch, calls } = stubFetch([
      { status: 200, body: plan },
      { status: 200, body: plan },
      { status: 200, body: { ...plan, applied: true } },
    ]);
    const io = testIo({ fetch, cwd: root, env: { ...env, PLENARY_SITE_KEY: "two" } });
    expect(await run(["metadata", "push", "--dir", "tree", "--prune"], io)).toBe(2);
    expect(io.out()).toContain("delete    role       two/old");
    expect(io.err()).toContain("Delete 1 entity from the instance?");
    expect(calls).toHaveLength(1);

    expect(await run(["metadata", "push", "--dir", "tree", "--prune", "-y"], io)).toBe(0);
    const bodies = calls.map((c) => JSON.parse(String(c.init.body)) as { apply: boolean; prune: boolean });
    expect(bodies.slice(1)).toEqual([{ apply: false, prune: true }, { apply: true, prune: true }].map((b) => expect.objectContaining(b)));
    expect(io.out()).toContain("Applied: 0 to create, 0 to update, 1 to delete, 1 unchanged.");
  });

  it("falls back to the models-only routes on a server without the whole-tree ones", async () => {
    seed({ "tree/models/post.yaml": "key: post\n" });
    const plan = { applied: false, changes: [{ key: "post", kind: "collection", action: "noop" }] };
    const { fetch, calls } = stubFetch([
      { status: 404, text: "404 page not found\n", headers: { "Content-Type": "text/plain" } },
      { status: 200, body: plan },
      { status: 404, text: "404 page not found\n", headers: { "Content-Type": "text/plain" } },
      { status: 200, body: { files: [{ path: "models/post.yaml", content: "key: post\n" }] } },
    ]);
    const io = testIo({ fetch, cwd: root, env });
    expect(await run(["metadata", "diff", "--dir", "tree"], io)).toBe(0);
    expect(calls.map((c) => c.url)).toEqual([
      "https://cms.example.com/api/v1/metadata/import",
      "https://cms.example.com/api/v1/metadata/models/import",
    ]);
    expect(io.out()).toContain("No changes: 1 unchanged.");
    expect(await run(["metadata", "pull", "--dir", "tree"], io)).toBe(0);
    expect(calls[3]?.url.startsWith("https://cms.example.com/api/v1/metadata/models")).toBe(true);
    expect(io.out()).toContain("wrote 1 file");
  });

  it("names the older server when the tree holds sites, or --prune, or --only sites is asked for", async () => {
    seed({ "tree/models/post.yaml": "key: post\n", "tree/sites/s.yaml": "key: s\n" });
    const notFound = { status: 404, text: "404 page not found\n", headers: { "Content-Type": "text/plain" } };
    const { fetch } = stubFetch([notFound, notFound, notFound]);
    const io = testIo({ fetch, cwd: root, env });
    expect(await run(["metadata", "diff", "--dir", "tree"], io)).toBe(2);
    expect(io.err()).toContain("predates the whole-tree metadata endpoints");
    expect(await run(["metadata", "diff", "--dir", "tree", "--only", "models", "--prune"], io)).toBe(2);
    expect(await run(["metadata", "pull", "--dir", "tree", "--only", "sites"], io)).toBe(2);
  });

  it("pull passes --only through and reports what the server omitted", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: { files: [{ path: "models/post.yaml", content: "key: post\n" }], omitted: ["sites"] } }]);
    const io = testIo({ fetch, cwd: root, env });
    expect(await run(["metadata", "pull", "--dir", "tree", "--only", "models,sites"], io)).toBe(0);
    expect(new URL(calls[0]?.url ?? "").searchParams.get("only")).toBe("models,sites");
    expect(io.err()).toContain("not included, the credential may not read them: sites");
    expect(io.out()).toContain("wrote 1 file");
  });

  it("with a site configured, moves that site's tree, roles included: site_key on every call", async () => {
    seed({ "tree/models/post.yaml": "key: post\n", "tree/roles/r.yaml": "key: r\n" });
    const plan = { applied: false, site_key: "two", changes: [{ key: "old", kind: "collection", action: "delete" }] };
    const { fetch, calls } = stubFetch([
      { status: 200, body: { files: [{ path: "models/post.yaml", content: "key: post\n" }, { path: "roles/r.yaml", content: "key: r\n" }], omitted: [], site_key: "two" } },
      { status: 200, body: plan },
      { status: 200, body: { ...plan, applied: true } },
    ]);
    const io = testIo({ fetch, cwd: root, env: { ...env, PLENARY_SITE_KEY: "two" } });
    expect(await run(["metadata", "pull", "--dir", "tree"], io)).toBe(0);
    const pull = new URL(calls[0]?.url ?? "");
    expect(pull.searchParams.get("site_key")).toBe("two");
    expect(pull.searchParams.get("only")).toBe("models,forms,roles,sites");

    expect(await run(["metadata", "push", "--dir", "tree", "--prune", "-y"], io)).toBe(0);
    expect(calls.slice(1).map((c) => new URL(c.url).searchParams.get("site_key"))).toEqual(["two", "two"]);
    const body = JSON.parse(String(calls[1]?.init.body)) as { files: { path: string }[] };
    expect(body.files.map((f) => f.path)).toEqual(["models/post.yaml", "roles/r.yaml"]);
  });

  it("--all-sites ignores the configured site and holds no roles", async () => {
    seed({ "tree/models/post.yaml": "key: post\n", "tree/roles/r.yaml": "key: r\n" });
    const { fetch, calls } = stubFetch([{ status: 200, body: { files: [], omitted: [] } }]);
    const io = testIo({ fetch, cwd: root, env: { ...env, PLENARY_SITE_KEY: "two" } });
    expect(await run(["metadata", "pull", "--dir", "tree", "--all-sites"], io)).toBe(0);
    const url = new URL(calls[0]?.url ?? "");
    expect(url.searchParams.has("site_key")).toBe(false);
    expect(url.searchParams.get("only")).toBe("models,forms,sites");
    // roles/ is outside the instance-wide tree: neither reported stale nor pushed.
    expect(io.out()).not.toContain("roles/r.yaml");

    expect(await run(["metadata", "pull", "--dir", "tree", "--all-sites", "--only", "roles"], io)).toBe(2);
    expect(io.err()).toContain("drop --all-sites");
  });

  it("refuses a pull or a prune when the server ignored the site; warns on a plain diff", async () => {
    seed({ "tree/models/post.yaml": "key: post\n" });
    const plan = { applied: false, changes: [{ key: "other", kind: "collection", action: "delete" }] };
    const { fetch, calls } = stubFetch([
      { status: 200, body: { files: [{ path: "models/other.yaml", content: "key: other\n" }] } },
      { status: 200, body: plan },
      { status: 200, body: plan },
    ]);
    const io = testIo({ fetch, cwd: root, env: { ...env, PLENARY_SITE_KEY: "two" } });
    expect(await run(["metadata", "pull", "--dir", "tree"], io)).toBe(2);
    expect(io.err()).toContain("predates per-site metadata");
    expect(await run(["metadata", "push", "--dir", "tree", "--prune", "-y"], io)).toBe(2);
    expect(io.err()).toContain("--prune would delete other sites' models");
    expect(calls).toHaveLength(2);
    expect(await run(["metadata", "diff", "--dir", "tree"], io)).toBe(0);
    expect(io.err()).toContain("warning: this server predates per-site metadata");
  });

  it("refuses an empty tree (exit 2) and reports a 422 with its path (exit 1)", async () => {
    seed({ "tree/models/bad.yaml": "key: [\n" });
    const { fetch } = stubFetch([{ status: 422, body: { error: { code: "metadata_invalid", vars: { message: "bad", path: "models/bad.yaml" } } } }]);
    const io = testIo({ fetch, cwd: root, env });
    expect(await run(["metadata", "diff", "--dir", "empty"], io)).toBe(2);
    expect(io.err()).toContain("no YAML files");
    expect(await run(["metadata", "diff", "--dir", "tree", "--only", "users"], io)).toBe(2);
    expect(io.err()).toContain('--only: unknown kind "users"');
    expect(await run(["metadata", "diff", "--dir", "tree"], io)).toBe(1);
    expect(io.err()).toContain("metadata_invalid (HTTP 422)");
    expect(io.err()).toContain("path: models/bad.yaml");
  });
});

describe("plenary models / forms", () => {
  it("lists as a table or JSON", async () => {
    const items = [{ id: "1", key: "post", kind: "collection", name_singular: "Post", active: true, fields_count: 3 }];
    const { fetch, calls } = stubFetch([{ status: 200, body: items }, { status: 200, body: items }]);
    const io = testIo({ fetch, env });
    expect(await run(["models", "list"], io)).toBe(0);
    expect(io.out()).toContain("KEY   KIND        NAME  FIELDS");
    expect(io.out()).toContain("post  collection  Post  3");
    const json = testIo({ fetch, env });
    expect(await run(["forms", "list", "--json"], json)).toBe(0);
    expect(JSON.parse(json.out())).toEqual(items);
    expect(calls.map((c) => c.url)).toEqual(["https://cms.example.com/api/v1/models", "https://cms.example.com/api/v1/forms"]);
  });

  it("get --yaml resolves the key to an id and prints the file", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: { id: "uuid-1", key: "post", fields: [] } },
      { status: 200, text: "key: post\n", headers: { "Content-Type": "application/yaml" } },
    ]);
    const io = testIo({ fetch, env });
    expect(await run(["models", "get", "post", "--yaml"], io)).toBe(0);
    expect(io.out()).toBe("key: post\n");
    expect(calls[1]?.url).toBe("https://cms.example.com/api/v1/models/uuid-1/yaml");
  });

  it("get prints a summary and the field table", async () => {
    const { fetch } = stubFetch([
      {
        status: 200,
        body: {
          id: "uuid-1", key: "post", kind: "collection", name_singular: "Post", name_plural: "Posts", active: true,
          sites: ["main"], entry_count: 4,
          fields: [{ key: "title", name: "Title", type: "text", required: true, localized: false }],
        },
      },
    ]);
    const io = testIo({ fetch, env });
    expect(await run(["models", "get", "post"], io)).toBe(0);
    expect(io.out()).toContain("Key      post");
    expect(io.out()).toContain("Entries  4");
    expect(io.out()).toContain("title  text  Title  required");
  });
});
