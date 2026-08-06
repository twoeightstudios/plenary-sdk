import { describe, it, expect } from "vitest";
import { isAllowedEditorOrigin, hasWildcardPattern } from "../src/index.js";

describe("isAllowedEditorOrigin", () => {
  it("matches exact origins", () => {
    expect(isAllowedEditorOrigin(["https://cms.example.com"], "https://cms.example.com")).toBe(true);
    expect(isAllowedEditorOrigin(["https://cms.example.com"], "https://evil.example.com")).toBe(false);
    expect(isAllowedEditorOrigin(["https://cms.example.com"], "http://cms.example.com")).toBe(false);
  });

  it("matches any pattern in the list", () => {
    const patterns = ["https://cms.example.com", "http://localhost"];
    expect(isAllowedEditorOrigin(patterns, "http://localhost")).toBe(true);
    expect(isAllowedEditorOrigin(patterns, "https://cms.example.com")).toBe(true);
    expect(isAllowedEditorOrigin(patterns, "https://other.com")).toBe(false);
  });

  it("is case-insensitive on host and scheme", () => {
    expect(isAllowedEditorOrigin(["HTTPS://CMS.Example.COM"], "https://cms.example.com")).toBe(true);
  });

  it("matches subdomain wildcards at any depth, never the apex", () => {
    const patterns = ["https://*.example.com"];
    expect(isAllowedEditorOrigin(patterns, "https://a.example.com")).toBe(true);
    expect(isAllowedEditorOrigin(patterns, "https://a.b.example.com")).toBe(true);
    expect(isAllowedEditorOrigin(patterns, "https://example.com")).toBe(false);
    // Suffix tricks must not pass.
    expect(isAllowedEditorOrigin(patterns, "https://evilexample.com")).toBe(false);
    expect(isAllowedEditorOrigin(patterns, "https://example.com.evil.com")).toBe(false);
  });

  it("requires the port to match unless the pattern wildcards it", () => {
    expect(isAllowedEditorOrigin(["http://localhost:5173"], "http://localhost:5173")).toBe(true);
    expect(isAllowedEditorOrigin(["http://localhost:5173"], "http://localhost:4000")).toBe(false);
    expect(isAllowedEditorOrigin(["http://localhost"], "http://localhost:5173")).toBe(false);
    expect(isAllowedEditorOrigin(["http://localhost:*"], "http://localhost:5173")).toBe(true);
    expect(isAllowedEditorOrigin(["http://localhost:*"], "http://localhost")).toBe(true);
    expect(isAllowedEditorOrigin(["http://localhost:*"], "http://localhost.evil.com")).toBe(false);
  });

  it("combines subdomain and port wildcards", () => {
    expect(isAllowedEditorOrigin(["https://*.example.com:*"], "https://pr-42.example.com:8443")).toBe(true);
  });

  it("rejects a bare * host and other malformed patterns", () => {
    expect(isAllowedEditorOrigin(["*"], "https://anything.com")).toBe(false);
    expect(isAllowedEditorOrigin(["https://*"], "https://anything.com")).toBe(false);
    expect(isAllowedEditorOrigin(["https://a.*.com"], "https://a.b.com")).toBe(false);
    expect(isAllowedEditorOrigin(["example.com"], "https://example.com")).toBe(false);
    expect(isAllowedEditorOrigin([""], "https://example.com")).toBe(false);
  });

  it("rejects malformed origins", () => {
    expect(isAllowedEditorOrigin(["https://example.com"], "not-an-origin")).toBe(false);
    expect(isAllowedEditorOrigin(["https://example.com"], "")).toBe(false);
  });
});

describe("hasWildcardPattern", () => {
  it("detects wildcards", () => {
    expect(hasWildcardPattern(["https://cms.example.com"])).toBe(false);
    expect(hasWildcardPattern(["https://cms.example.com", "https://*.example.com"])).toBe(true);
    expect(hasWildcardPattern(["http://localhost:*"])).toBe(true);
  });
});
