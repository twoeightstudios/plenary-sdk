import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { stubFetch, testIo } from "./helpers.js";

const env = { PLENARY_BASE_URL: "https://cms.example.com", PLENARY_CLI_API_KEY: "pln_prv_k", PLENARY_SITE_KEY: "main", PLENARY_LOCALE: "en-us" };

const company = { id: "f1", site_key: "main", parent_id: null, name: "Company", slug: "company", path: "/company", entry_count: 3 };
const team = { id: "f2", site_key: "main", parent_id: "f1", name: "Team", slug: "team", path: "/company/team", entry_count: 1 };

function call(c: { url: string; init: RequestInit } | undefined): string {
  const url = new URL(c?.url ?? "");
  return `${c?.init.method ?? "GET"} ${url.pathname}${url.search}`;
}

describe("plenary folders", () => {
  it("list prints a model's folders with their entry counts", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: { folders: [company, team], entry_count: 9 } }]);
    const io = testIo({ fetch, env });
    expect(await run(["folders", "list", "page"], io)).toBe(0);
    expect(call(calls[0])).toBe("GET /api/v1/content/page/folders?site_key=main");
    expect(io.out()).toMatch(/f2\s+\/company\/team\s+Team\s+1/);
  });

  it("get finds a folder by path", async () => {
    const { fetch } = stubFetch([{ status: 200, body: { folders: [company, team] } }]);
    const io = testIo({ fetch, env });
    expect(await run(["folders", "get", "page", "/company/team/"], io)).toBe(0);
    expect(JSON.parse(io.out())).toMatchObject({ id: "f2" });
  });

  it("create resolves the parent path and takes the last segment as the slug", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: { folders: [company] } },
      { status: 201, body: team },
    ]);
    const io = testIo({ fetch, env });
    expect(await run(["folders", "create", "page", "/company/team", "--name", "Team"], io)).toBe(0);
    expect(call(calls[1])).toBe("POST /api/v1/content/page/folders?site_key=main");
    expect(JSON.parse(String(calls[1]?.init.body))).toEqual({ parent_id: "f1", name: "Team", slug: "team" });
    expect(io.out()).toBe("created f2  /company/team\n");
  });

  it("create at the top level needs no lookup and names the folder after its slug", async () => {
    const { fetch, calls } = stubFetch([{ status: 201, body: company }]);
    const io = testIo({ fetch, env });
    expect(await run(["folders", "create", "page", "company"], io)).toBe(0);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ parent_id: null, name: "company", slug: "company" });
  });

  it("create fails when the parent does not exist", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: { folders: [] } }]);
    const io = testIo({ fetch, env });
    expect(await run(["folders", "create", "page", "/company/team"], io)).toBe(2);
    expect(io.err()).toContain("no folder /company");
    expect(calls).toHaveLength(1);
  });

  it("delete resolves a path and deletes by id", async () => {
    const { fetch, calls } = stubFetch([{ status: 200, body: { folders: [company, team] } }, { status: 204 }]);
    const io = testIo({ fetch, env });
    expect(await run(["folders", "delete", "page", "/company", "-y"], io)).toBe(0);
    expect(call(calls[1])).toBe("DELETE /api/v1/content/page/folders/f1?site_key=main");
    expect(io.out()).toBe("deleted f1  /company\n");
  });
});

describe("plenary media folders", () => {
  it("list and create go to the media library's folders", async () => {
    const brand = { id: "m1", site_key: "main", parent_id: null, name: "Brand", slug: "brand", path: "/brand", media_count: 4 };
    const { fetch, calls } = stubFetch([
      { status: 200, body: { folders: [brand] } },
      { status: 200, body: { folders: [brand] } },
      { status: 201, body: { ...brand, id: "m2", slug: "logos", path: "/brand/logos", parent_id: "m1" } },
    ]);
    const io = testIo({ fetch, env });
    expect(await run(["media", "folders", "list"], io)).toBe(0);
    expect(call(calls[0])).toBe("GET /api/v1/media/folders?site_key=main");
    expect(io.out()).toMatch(/MEDIA[\s\S]*\/brand\s+Brand\s+4/);
    expect(await run(["media", "folders", "create", "/brand/logos"], io)).toBe(0);
    expect(JSON.parse(String(calls[2]?.init.body))).toEqual({ parent_id: "m1", name: "logos", slug: "logos" });
  });
});

describe("--folder-path", () => {
  it("entries create files the entry in the folder at that path", async () => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: { folders: [company, team] } },
      { status: 201, body: { id: "e1", slug: "hi", status: "draft" } },
    ]);
    const io = testIo({ fetch, env });
    expect(await run(["entries", "create", "page", "--data", "{}", "--folder-path", "/company/team"], io)).toBe(0);
    expect(JSON.parse(String(calls[1]?.init.body))).toMatchObject({ folder_id: "f2" });
  });

  it("refuses --folder with --folder-path", async () => {
    const io = testIo({ fetch: stubFetch([]).fetch, env });
    expect(await run(["entries", "create", "page", "--data", "{}", "--folder", "f1", "--folder-path", "/x"], io)).toBe(2);
    expect(io.err()).toContain("not both");
  });

  it("media upload resolves the media folder path", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "plenary-cli-folders-"));
    try {
      const file = path.join(dir, "logo.svg");
      writeFileSync(file, "<svg/>");
      const { fetch, calls } = stubFetch([
        { status: 200, body: { folders: [{ ...company, id: "m1", path: "/brand" }] } },
        { status: 201, body: { media_id: "x1", file_name: "logo.svg" } },
      ]);
      const io = testIo({ fetch, env });
      expect(await run(["media", "upload", file, "--folder-path", "/brand"], io)).toBe(0);
      expect((calls[1]?.init.body as FormData).get("folder_id")).toBe("m1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
