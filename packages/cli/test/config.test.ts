import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findConfigFile, readDotEnv, readProjectConfig, resolveContext } from "../src/config.js";
import { CliError } from "../src/errors.js";
import { testIo } from "./helpers.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "plenary-cli-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("findConfigFile", () => {
  it("finds plenary.json in a parent directory", () => {
    writeFileSync(path.join(root, "plenary.json"), "{}");
    const nested = path.join(root, "a", "b");
    mkdirSync(nested, { recursive: true });
    expect(findConfigFile(nested)).toBe(path.join(root, "plenary.json"));
  });

  it("returns undefined when there is none", () => {
    expect(findConfigFile(root)).toBeUndefined();
  });
});

describe("readProjectConfig", () => {
  it("rejects unknown keys and non-string values", () => {
    const file = path.join(root, "plenary.json");
    writeFileSync(file, JSON.stringify({ baseUrl: "x", apiKey: "secret" }));
    expect(() => readProjectConfig(file)).toThrow(/unknown key "apiKey"/);
    writeFileSync(file, JSON.stringify({ baseUrl: 1 }));
    expect(() => readProjectConfig(file)).toThrow(/must be a string/);
    writeFileSync(file, "nope");
    expect(() => readProjectConfig(file)).toThrow(CliError);
  });
});

describe("readDotEnv", () => {
  it("reads only PLENARY_* lines, honoring quotes, comments and export", () => {
    const file = path.join(root, ".env");
    writeFileSync(
      file,
      [
        "# comment",
        "PLENARY_BASE_URL=https://cms.example.com",
        'export PLENARY_CLI_API_KEY="pln_prv_x"',
        "PLENARY_LOCALE='en-us'",
        "OTHER=ignored",
        "",
      ].join("\n"),
    );
    expect(readDotEnv(file)).toEqual({
      PLENARY_BASE_URL: "https://cms.example.com",
      PLENARY_CLI_API_KEY: "pln_prv_x",
      PLENARY_LOCALE: "en-us",
    });
  });

  it("is empty for a missing file", () => {
    expect(readDotEnv(path.join(root, "nope"))).toEqual({});
  });
});

describe("resolveContext precedence", () => {
  it("flag > env > .env > plenary.json > default", () => {
    writeFileSync(
      path.join(root, "plenary.json"),
      JSON.stringify({ baseUrl: "https://file/", siteKey: "file-site", locale: "file-loc", metadataDir: "meta" }),
    );
    writeFileSync(path.join(root, ".env"), "PLENARY_SITE_KEY=dotenv-site\nPLENARY_CLI_API_KEY=dotenv-key\n");
    const nested = path.join(root, "sub");
    mkdirSync(nested);

    const io = testIo({ cwd: nested, env: { PLENARY_LOCALE: "env-loc", PLENARY_CLI_API_KEY: "env-key" } });
    const ctx = resolveContext({ baseUrl: "https://flag" }, io);
    expect(ctx.baseUrl).toBe("https://flag");
    expect(ctx.siteKey).toBe("dotenv-site");
    expect(ctx.locale).toBe("env-loc");
    expect(ctx.apiKey).toBe("env-key");
    expect(ctx.metadataDir).toBe("meta");
    expect(ctx.projectRoot).toBe(root);
    expect(ctx.configPath).toBe(path.join(root, "plenary.json"));

    const plain = resolveContext({}, io);
    expect(plain.baseUrl).toBe("https://file");
  });

  it("defaults with nothing configured", () => {
    const ctx = resolveContext({}, testIo({ cwd: root }));
    expect(ctx.baseUrl).toBeUndefined();
    expect(ctx.metadataDir).toBe("plenary");
    expect(ctx.projectRoot).toBe(root);
    expect(ctx.json).toBe(false);
  });

  it("ignores PLENARY_API_KEY, which belongs to the site", () => {
    writeFileSync(path.join(root, ".env"), "PLENARY_API_KEY=pln_pub_site\n");
    const ctx = resolveContext({}, testIo({ cwd: root, env: { PLENARY_API_KEY: "pln_pub_site" } }));
    expect(ctx.apiKey).toBeUndefined();
  });

  it("refuses an explicit --config that does not exist", () => {
    expect(() => resolveContext({ config: "missing.json" }, testIo({ cwd: root }))).toThrow(/config file not found/);
  });
});
