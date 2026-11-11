import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { parseSort, parseWhere } from "../src/entries/query.js";
import { stubFetch, testIo } from "./helpers.js";

const env = { PLENARY_BASE_URL: "https://cms.example.com", PLENARY_CLI_API_KEY: "pln_prv_k", PLENARY_SITE_KEY: "main", PLENARY_LOCALE: "en-us" };

const entry = {
  id: "e1", site_key: "main", model_key: "post", slug: "hello", locale: "en-us", title: "Hello", status: "draft",
  published_at: null, publish_at: null, unpublish_at: "2030-01-01T00:00:00Z", created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-02T00:00:00Z", folder_id: "f1", path: "/", data: { title: "Hello", body: "x", ref: { content_id: "r1", model_key: "author" } },
};

function query(url: string | undefined): URLSearchParams {
  return new URL(url ?? "").searchParams;
}

describe("parseWhere / parseSort", () => {
  it("compiles equality, operators, lists, and null checks", () => {
    expect(parseWhere(["title=Hi", "n=$gte:3", "tag=$in:a, b", "x=$is_null", "y=$is_null:false", "n=$lt:9"])).toEqual({
      title: "Hi",
      n: { $gte: "3", $lt: "9" },
      tag: { $in: ["a", "b"] },
      x: { $is_null: true },
      y: { $is_null: false },
    });
    expect(() => parseWhere(["bad"])).toThrow(/expected field=value/);
    expect(() => parseWhere(["a=$nope:1"])).toThrow(/unknown operator/);
    expect(parseSort(["a", "b:desc"])).toEqual({ a: "asc", b: "desc" });
    expect(() => parseSort(["a:up"])).toThrow(/expected field/);
  });
});

describe("plenary entries list / get", () => {
  it("goes through @plenary/client with the compiled query and renders a table", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: [entry], headers: { "X-Total-Count": "7" } }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "list", "post", "-w", "status=published", "-s", "updated_at:desc", "--limit", "2", "--count", "--include", "title"], io)).toBe(0);
    const q = query(calls[0]?.url);
    expect(calls[0]?.url.startsWith("https://cms.example.com/api/v1/content/post?")).toBe(true);
    expect(q.get("site_key")).toBe("main");
    expect(q.get("locale")).toBe("en-us");
    expect(q.get("where:status")).toBe("published");
    expect(q.get("sort:updated_at")).toBe("desc");
    expect(q.get("limit")).toBe("2");
    expect(q.get("count")).toBe("true");
    expect(q.get("include")).toBe("title");
    expect(io.out()).toContain("e1  draft   hello  Hello  2026-01-02T00:00:00Z");
    expect(io.out()).toContain("1 of 7");
  });

  it("prints a blank cell for a column --include left out", async () => {
    const { fetch } = stubFetch([{ status: 200, body: [{ id: "e1", slug: "hello" }] }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "list", "post", "--include", "slug"], io)).toBe(0);
    expect(io.out()).toMatch(/^e1 +hello$/m);
  });

  it("points a singleton model at entries get", async () => {
    const { fetch } = stubFetch([{ status: 200, body: entry }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "list", "settings"], io)).toBe(2);
    expect(io.err()).toContain("settings is a singleton; use 'plenary entries get settings'");
  });

  it("resolves the locale from the site when none is configured", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: [{ key: "main", default_locale: "fr-ca" }] },
      { status: 200, body: entry },
    ]);
    const io = testIo({ fetch, env: { ...env, PLENARY_LOCALE: "" } });
    expect(await run(["entries", "get", "post", "hello"], io)).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/sites");
    expect(query(calls[1]?.url).get("locale")).toBe("fr-ca");
    expect(JSON.parse(io.out()).id).toBe("e1");
  });

  it("get without a slug reads the singleton; a missing site key is a usage error", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: entry }]);
    expect(await run(["entries", "get", "settings"], testIo({ fetch, env }))).toBe(0);
    expect(calls[0]?.url.startsWith("https://cms.example.com/api/v1/content/settings?")).toBe(true);
    const io = testIo({ fetch, env: { ...env, PLENARY_SITE_KEY: "" } });
    expect(await run(["entries", "list", "post"], io)).toBe(2);
    expect(io.err()).toContain("no site key");
  });
});

describe("plenary entries create / update / delete / publish", () => {
  it("create posts fields with the site key and intrinsics, then publishes", async () => {
    const { fetch, calls } = stubFetch([{ status: 201, body: entry }, { status: 200, body: { ...entry, status: "published" } }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "create", "post", "-d", '{"title":"Hi"}', "--slug", "hi", "--note", "seed", "--publish"], io)).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/content/post?site_key=main");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ fields: { title: "Hi" }, locale: "en-us", slug: "hi", note: "seed" });
    expect(calls[1]?.url).toBe("https://cms.example.com/api/v1/content/e1/publish");
    expect(io.out()).toBe("created e1  hello  (published)\n");
  });

  it("update merges --data into the current fields, drops nulls, and carries the intrinsics", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: entry }, { status: 200, body: entry }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "update", "post", "hello", "-d", '{"title":"New","body":null}', "--note", "why"], io)).toBe(0);
    expect(calls[1]?.url).toBe("https://cms.example.com/api/v1/content/e1");
    expect(calls[1]?.init.method).toBe("PUT");
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({
      fields: { title: "New", ref: { content_id: "r1", model_key: "author" } },
      slug: "hello", locale: "en-us", folder_id: "f1", publish_at: null, unpublish_at: "2030-01-01T00:00:00Z", note: "why",
    });
  });

  it("archive needs -y without a terminal and sends the note on the query string", async () => {
    const { fetch, calls } = stubFetch([{ status: 204 }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "archive", "e1"], io)).toBe(2);
    expect(io.err()).toContain("pass -y");
    expect(await run(["entries", "archive", "e1", "-y", "--note", "gone"], io)).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/content/e1?note=gone");
    expect(calls[0]?.init.method).toBe("DELETE");
    expect(io.out()).toBe("archived e1\n");
  });

  it("delete refuses without --permanent, then purges with it", async () => {
    const { fetch, calls } = stubFetch([{ status: 204 }]);
    const io = testIo({ fetch, env });
    // An old script's `entries delete -y` must never become a purge: it errors with a hint.
    expect(await run(["entries", "delete", "e1", "-y"], io)).toBe(2);
    expect(io.err()).toContain("entries archive");
    expect(calls).toHaveLength(0);
    expect(await run(["entries", "delete", "e1", "--permanent"], io)).toBe(2);
    expect(io.err()).toContain("cannot be undone");
    expect(io.err()).toContain("pass -y");
    expect(await run(["entries", "delete", "e1", "--permanent", "-y"], io)).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/content/e1?permanent=true");
    expect(calls[0]?.init.method).toBe("DELETE");
    expect(io.out()).toBe("deleted e1\n");
  });

  it("archived lists the model's archived entries with the total", async () => {
    const row = { id: "e1", revision_id: "r9", title: "Hello", slug: "hello", archived_at: "2026-02-01T00:00:00Z", actor: { type: "user", label: "ed@x.io" } };
    const { fetch, calls } = stubFetch([{ status: 200, body: [row], headers: { "X-Total-Count": "3" } }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "archived", "post", "--limit", "1"], io)).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/content/post/entries/archived?site_key=main&limit=1");
    expect(io.out()).toContain("e1  hello  Hello  2026-02-01T00:00:00Z  ed@x.io");
    expect(io.out()).toContain("1 of 3");
  });

  it("restore replays the entry's delete revision and refuses a live entry", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: [{ id: "r9", action: "delete" }] },
      { status: 200, body: entry },
      { status: 200, body: [{ id: "r8", action: "update" }] },
    ]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "restore", "e1", "--note", "back"], io)).toBe(0);
    expect(calls[0]?.url).toBe("https://cms.example.com/api/v1/content/e1/revisions?limit=1");
    expect(calls[1]?.url).toBe("https://cms.example.com/api/v1/revisions/r9/restore");
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ note: "back" });
    expect(io.out()).toBe("restored e1  hello  (draft)\n");
    const io2 = testIo({ fetch, env });
    expect(await run(["entries", "restore", "e1"], io2)).toBe(2);
    expect(io2.err()).toContain("not archived: its newest revision is a update");
    expect(calls).toHaveLength(3);
  });

  it("publish and unpublish post to the lifecycle routes", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: entry }, { status: 200, body: entry }]);
    expect(await run(["entries", "publish", "e1"], testIo({ fetch, env }))).toBe(0);
    expect(await run(["entries", "unpublish", "e1"], testIo({ fetch, env }))).toBe(0);
    expect(calls.map((c) => c.url)).toEqual(["https://cms.example.com/api/v1/content/e1/publish", "https://cms.example.com/api/v1/content/e1/unpublish"]);
  });
});

// A published entry carries its unpublished edits in `draft`; the live copy is
// untouched until the entry is published again.
describe("plenary entries with changes pending", () => {
  const pending = {
    ...entry,
    status: "published",
    draft: { slug: "hello-2", data: { title: "Pending", body: "y" }, updated_at: "2026-01-03T00:00:00Z" },
  };

  it("update merges --data into the pending copy and --publish makes it live", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: pending }, { status: 200, body: pending }, { status: 200, body: { ...entry, status: "published" } }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "update", "post", "hello", "-d", '{"title":"Newer"}', "--publish"], io)).toBe(0);
    expect(calls[1]?.init.method).toBe("PUT");
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({
      fields: { title: "Newer", body: "y" },
      slug: "hello-2", locale: "en-us", folder_id: "f1", publish_at: null, unpublish_at: "2030-01-01T00:00:00Z",
    });
    expect(calls[2]?.url).toBe("https://cms.example.com/api/v1/content/e1/publish");
    expect(io.out()).toBe("updated e1  hello  (published)\n");
  });

  it("the table and the report mark the status with a star", async () => {
    const { fetch } = stubFetch([{ status: 200, body: [pending] }, { status: 200, body: pending }, { status: 200, body: pending }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "list", "post"], io)).toBe(0);
    expect(io.out()).toContain("published*");
    const io2 = testIo({ fetch, env });
    expect(await run(["entries", "update", "post", "hello"], io2)).toBe(0);
    expect(io2.out()).toBe("updated e1  hello  (published*)\n");
  });

  it("unpublish --draft and discard reach their routes", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: entry }, { status: 200, body: { ...entry, status: "published" } }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "unpublish", "e1", "--draft", "merge"], io)).toBe(0);
    expect(await run(["entries", "discard", "e1", "--note", "nope"], io)).toBe(0);
    expect(calls.map((c) => `${c.init.method} ${c.url}`)).toEqual([
      "POST https://cms.example.com/api/v1/content/e1/unpublish?draft=merge",
      "DELETE https://cms.example.com/api/v1/content/e1/draft?note=nope",
    ]);
    expect(io.out()).toBe("unpublished e1  hello  (draft)\ndiscarded e1  hello  (published)\n");
  });
});

describe("plenary entries export / import", () => {
  it("export pages through every entry as NDJSON", async () => {
    const page = Array.from({ length: 100 }, (_, i) => ({ ...entry, id: `e${i}` }));
    const { fetch, calls } = stubFetch([{ status: 200, body: page }, { status: 200, body: [entry] }]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "export", "post"], io)).toBe(0);
    expect(io.out().trim().split("\n")).toHaveLength(101);
    expect(query(calls[0]?.url).get("offset")).toBe("0");
    expect(query(calls[1]?.url).get("offset")).toBe("100");
  });

  it("import accepts exported entries and bare bodies, keeps going on failure, exits 1", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "plenary-cli-import-"));
    try {
      const file = path.join(dir, "in.ndjson");
      writeFileSync(file, [JSON.stringify(entry), '{"fields":{"title":"B"},"slug":"b"}', "", '{"nope":1}'].join("\n") + "\n");
      const { fetch, calls } = stubFetch([
        { status: 201, body: entry },
        { status: 422, body: { error: { code: "entry_slug_taken" } } },
      ]);
      const io = testIo({ fetch, env });
      expect(await run(["entries", "import", "post", file], io)).toBe(1);
      expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
        fields: entry.data, slug: "hello", locale: "en-us", folder_id: "f1", unpublish_at: "2030-01-01T00:00:00Z",
      });
      expect(io.out()).toContain("ok    e1  hello");
      expect(io.out()).toContain("fail  line 2: entry_slug_taken");
      expect(io.out()).toContain("fail  line 3: expected an object with fields or data");
      expect(io.err()).toContain("1 created, 2 failed");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("import --upsert updates the entry a slug names and creates the rest", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "plenary-cli-import-"));
    try {
      const file = path.join(dir, "in.ndjson");
      writeFileSync(file, ['{"fields":{"title":"A"},"slug":"hello"}', '{"fields":{"title":"B"},"slug":"b"}', '{"fields":{}}'].join("\n"));
      const { fetch, calls } = stubFetch([
        { status: 200, body: entry },
        { status: 200, body: { ...entry, data: { title: "A" } } },
        { status: 404, body: { error: { code: "entry_not_found" } } },
        { status: 201, body: { ...entry, id: "e2", slug: "b" } },
      ]);
      const io = testIo({ fetch, env });
      expect(await run(["entries", "import", "post", file, "--upsert"], io)).toBe(1);
      expect(calls.map((c) => `${c.init.method ?? "GET"} ${new URL(c.url).pathname}`)).toEqual([
        "GET /api/v1/content/post/hello",
        "PUT /api/v1/content/e1",
        "GET /api/v1/content/post/b",
        "POST /api/v1/content/post",
      ]);
      // The line's fields replace the entry's; the folder and schedule it doesn't state are kept.
      expect(JSON.parse(String(calls[1]?.init.body))).toEqual({
        fields: { title: "A" }, slug: "hello", locale: "en-us", folder_id: "f1", publish_at: null, unpublish_at: "2030-01-01T00:00:00Z",
      });
      expect(io.out()).toContain("ok    e1  hello  (updated)");
      expect(io.out()).toContain("ok    e2  b\n");
      expect(io.out()).toContain("fail  line 3: --upsert needs a slug on every line");
      expect(io.err()).toContain("1 created, 1 updated, 1 failed");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("plenary media", () => {
  it("upload sends multipart with upload_file, site, folder and visibility", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "plenary-cli-media-"));
    try {
      const file = path.join(dir, "pic.png");
      writeFileSync(file, Buffer.from([1, 2, 3]));
      const { fetch, calls } = stubFetch([{ status: 201, body: { media_id: "m1", file_name: "pic.png" } }]);
      const io = testIo({ fetch, env });
      expect(await run(["media", "upload", file, "--folder", "f9", "--private"], io)).toBe(0);
      const form = calls[0]?.init.body as FormData;
      expect(form).toBeInstanceOf(FormData);
      expect((form.get("upload_file") as File).name).toBe("pic.png");
      expect(form.get("site_key")).toBe("main");
      expect(form.get("folder_id")).toBe("f9");
      expect(form.get("visibility")).toBe("private");
      expect((calls[0]?.init.headers as Record<string, string>)["Content-Type"]).toBeUndefined();
      expect(io.out()).toBe("m1  pic.png\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("upload --skip-existing skips a file already in the folder and uploads the rest", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "plenary-cli-media-"));
    try {
      const a = path.join(dir, "a(1).png");
      const b = path.join(dir, "b.png");
      writeFileSync(a, Buffer.from([1]));
      writeFileSync(b, Buffer.from([2]));
      const { fetch, calls } = stubFetch([
        // Same name in another folder, and the match in this one.
        { status: 200, body: [{ media_id: "m0", file_name: "a(1).png", folder_id: null }, { media_id: "m1", file_name: "a(1).png", folder_id: "f9" }] },
        { status: 200, body: [{ media_id: "m5", file_name: "b.png", folder_id: null }] },
        { status: 201, body: { media_id: "m2", file_name: "b.png" } },
      ]);
      const io = testIo({ fetch, env });
      expect(await run(["media", "upload", a, b, "--folder", "f9", "--skip-existing"], io)).toBe(0);
      expect(query(calls[0]?.url).get("search")).toBe("^a\\(1\\)\\.png$");
      expect(query(calls[0]?.url).get("site_key")).toBe("main");
      expect(calls[2]?.init.method).toBe("POST");
      expect(io.out()).toBe("m1  a(1).png  (exists)\nm2  b.png\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("list passes the filters through and renders sizes", async () => {
    const item = { media_id: "m1", media_type: "image", mime_type: "image/png", file_name: "a.png", file_size: 2048, path: "/", visibility: "public" };
    const { fetch, calls } = stubFetch([{ status: 200, body: [item] }]);
    const io = testIo({ fetch, env });
    expect(await run(["media", "list", "--search", "logo", "--path", "/brand", "--limit", "5"], io)).toBe(0);
    const q = query(calls[0]?.url);
    expect(q.get("search")).toBe("logo");
    expect(q.get("path_prefix")).toBe("/brand");
    expect(q.get("limit")).toBe("5");
    expect(io.out()).toContain("m1  image  a.png  2.0 KB  /     public");
  });
});

describe("plenary forms entries", () => {
  const fe = { id: "s1", form_key: "contact", site_key: "main", status: "new", created_at: "2026-01-01T00:00:00Z", data: { email: "a@b.c", name: "A" } };

  it("list compiles the query with the site key and shows a data summary", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: [fe], headers: { "X-Total-Count": "3" } }]);
    const io = testIo({ fetch, env });
    expect(await run(["forms", "entries", "list", "contact", "-w", "status=new", "-s", "created_at:desc", "--count"], io)).toBe(0);
    const q = query(calls[0]?.url);
    expect(calls[0]?.url.startsWith("https://cms.example.com/api/v1/forms/contact/entries?")).toBe(true);
    expect(q.get("site_key")).toBe("main");
    expect(q.get("where:status")).toBe("new");
    expect(q.get("sort:created_at")).toBe("desc");
    expect(io.out()).toContain("s1  new     main  2026-01-01T00:00:00Z  email=a@b.c name=A");
    expect(io.out()).toContain("1 of 3");
  });

  it("export writes NDJSON", async () => {
    const { fetch } = stubFetch([{ status: 200, body: [fe] }]);
    const io = testIo({ fetch, env });
    expect(await run(["forms", "entries", "export", "contact"], io)).toBe(0);
    expect(JSON.parse(io.out().trim())).toEqual(fe);
  });
});
