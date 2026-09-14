import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { isTreePath, readTree, writeTree } from "../src/metadata/dir.js";
import { formatPlan } from "../src/metadata/plan.js";
import { stubFetch, testIo } from "./helpers.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "plenary-cli-meta-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const env = { PLENARY_BASE_URL: "https://cms.example.com", PLENARY_API_KEY: "pln_prv_k" };

function seed(files: Record<string, string>) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
}

describe("tree", () => {
  it("reads only models/*.yaml and forms/*.yaml, sorted", () => {
    seed({
      "models/b.yaml": "key: b\n",
      "models/a.yaml": "key: a\n",
      "models/notes.txt": "x",
      "forms/c.yaml": "key: c\n",
      "roles/r.yaml": "key: r\n",
      "models/deeper/d.yaml": "key: d\n",
    });
    expect(readTree(root).map((f) => f.path)).toEqual(["forms/c.yaml", "models/a.yaml", "models/b.yaml"]);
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

  it("isTreePath", () => {
    expect(isTreePath("models/a.yaml")).toBe(true);
    expect(isTreePath("forms/a.yaml")).toBe(true);
    expect(isTreePath("roles/a.yaml")).toBe(false);
    expect(isTreePath("models/a.yml")).toBe(false);
    expect(isTreePath("a.yaml")).toBe(false);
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
});

describe("plenary metadata", () => {
  it("pull writes the server's files into the configured directory and reports stale ones", async () => {
    seed({ "plenary.json": JSON.stringify({ baseUrl: "https://cms.example.com", metadataDir: "cms" }), "cms/models/gone.yaml": "x" });
    const { fetch, calls } = stubFetch([{ status: 200, body: { files: [{ path: "models/post.yaml", content: "key: post\n" }] } }]);
    const io = testIo({ fetch, cwd: root, env: { PLENARY_API_KEY: "k" } });
    expect(await run(["metadata", "pull"], io)).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/metadata/models");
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

  it("diff posts the tree with apply:false; push with apply:true; --dry-run is diff", async () => {
    seed({ "tree/models/post.yaml": "key: post\n", "tree/forms/contact.yaml": "key: contact\n" });
    const result = { applied: false, changes: [{ key: "post", kind: "collection", action: "update" }] };
    const { fetch, calls } = stubFetch([
      { status: 200, body: result },
      { status: 200, body: { ...result, applied: true } },
      { status: 200, body: result },
    ]);
    const io = testIo({ fetch, cwd: root, env });
    expect(await run(["metadata", "diff", "--dir", "tree"], io)).toBe(0);
    expect(await run(["metadata", "push", "--dir", "tree"], io)).toBe(0);
    expect(await run(["metadata", "push", "--dir", "tree", "--dry-run"], io)).toBe(0);
    const bodies = calls.map((c) => JSON.parse(String(c.init.body)) as { files: unknown[]; apply: boolean });
    expect(bodies.map((b) => b.apply)).toEqual([false, true, false]);
    expect(bodies[0]?.files).toEqual([
      { path: "forms/contact.yaml", content: "key: contact\n" },
      { path: "models/post.yaml", content: "key: post\n" },
    ]);
    expect(io.out()).toContain("Plan: 0 to create, 1 to update");
    expect(io.out()).toContain("Applied: 0 to create, 1 to update");
  });

  it("refuses an empty tree (exit 2) and reports a 422 with its path (exit 1)", async () => {
    seed({ "tree/models/bad.yaml": "key: [\n" });
    const { fetch } = stubFetch([{ status: 422, body: { error: { code: "metadata_invalid", vars: { message: "bad", path: "models/bad.yaml" } } } }]);
    const io = testIo({ fetch, cwd: root, env });
    expect(await run(["metadata", "diff", "--dir", "empty"], io)).toBe(2);
    expect(io.err()).toContain("no YAML files");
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
