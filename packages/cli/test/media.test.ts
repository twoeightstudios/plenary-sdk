import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { run } from "../src/cli.js";
import { mimeForFile } from "../src/commands/media.js";
import { stubFetch, testIo } from "./helpers.js";

const env = { PLENARY_BASE_URL: "https://cms.example.com", PLENARY_CLI_API_KEY: "pln_prv_k", PLENARY_SITE_KEY: "main" };
const dir = mkdtempSync(path.join(tmpdir(), "plenary-media-"));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("plenary media upload", () => {
  it("declares each file's type from its extension", async () => {
    const file = path.join(dir, "logo.SVG");
    writeFileSync(file, "<svg xmlns='http://www.w3.org/2000/svg'/>");
    const { fetch, calls } = stubFetch([{ status: 201, body: { media_id: "m1", file_name: "logo.SVG" } }]);

    expect(await run(["media", "upload", file], testIo({ fetch, env }))).toBe(0);

    const part = (calls[0]?.init.body as FormData).get("upload_file") as File;
    expect(part.type).toBe("image/svg+xml");
    expect(part.name).toBe("logo.SVG");
  });

  it("falls back to application/octet-stream for an unknown extension", () => {
    expect(mimeForFile("photo.jpeg")).toBe("image/jpeg");
    expect(mimeForFile("data.bin")).toBe("application/octet-stream");
    expect(mimeForFile("README")).toBe("application/octet-stream");
  });
});
