import { describe, it, expect } from "vitest";
import {
  DEFAULT_CUTOFFS,
  STYLE_PROP_FOR_BREAKPOINT,
  compileNodeCss,
  effectiveStyle,
  readNodeStyles,
  resolveCutoffs,
} from "../src/index.js";

describe("readNodeStyles", () => {
  it("reads the three layers off their props", () => {
    const styles = readNodeStyles({
      style: { color: "red" },
      styleTablet: { color: "green" },
      styleMobile: { color: "blue" },
      other: 1,
    });
    expect(styles).toEqual({
      base: { color: "red" },
      tablet: { color: "green" },
      mobile: { color: "blue" },
    });
  });

  it("ignores non-object layers", () => {
    const styles = readNodeStyles({ style: "nope", styleTablet: ["x"], styleMobile: null });
    expect(styles).toEqual({ base: undefined, tablet: undefined, mobile: undefined });
  });

  it("prop names match the locked storage shape", () => {
    expect(STYLE_PROP_FOR_BREAKPOINT).toEqual({
      base: "style",
      tablet: "styleTablet",
      mobile: "styleMobile",
    });
  });
});

describe("effectiveStyle", () => {
  const styles = {
    base: { color: "red", padding: "10px", margin: "1px" },
    tablet: { color: "green", padding: "8px" },
    mobile: { color: "blue" },
  };

  it("base is just the base layer", () => {
    expect(effectiveStyle(styles, "base")).toEqual(styles.base);
  });

  it("tablet overlays base per-property", () => {
    expect(effectiveStyle(styles, "tablet")).toEqual({
      color: "green",
      padding: "8px",
      margin: "1px",
    });
  });

  it("mobile overlays tablet over base, per-property", () => {
    expect(effectiveStyle(styles, "mobile")).toEqual({
      color: "blue", // mobile wins
      padding: "8px", // tablet still applies at mobile widths
      margin: "1px", // base shows through
    });
  });

  it("tolerates absent layers", () => {
    expect(effectiveStyle({}, "mobile")).toEqual({});
    expect(effectiveStyle({ mobile: { color: "blue" } }, "tablet")).toEqual({});
    expect(effectiveStyle({ mobile: { color: "blue" } }, "mobile")).toEqual({ color: "blue" });
  });
});

describe("resolveCutoffs", () => {
  it("defaults to 1024/640", () => {
    expect(resolveCutoffs(undefined)).toEqual(DEFAULT_CUTOFFS);
    expect(resolveCutoffs({})).toEqual(DEFAULT_CUTOFFS);
  });

  it("honors declared cutoffs, individually", () => {
    expect(resolveCutoffs({ breakpoints: { tablet: 900 } })).toEqual({ tablet: 900, mobile: 640 });
    expect(resolveCutoffs({ breakpoints: { tablet: 900, mobile: 480 } })).toEqual({
      tablet: 900,
      mobile: 480,
    });
  });

  it("rejects non-positive, non-finite, and non-numeric cutoffs", () => {
    expect(resolveCutoffs({ breakpoints: { tablet: 0, mobile: -5 } })).toEqual(DEFAULT_CUTOFFS);
    expect(
      resolveCutoffs({ breakpoints: { tablet: Number.NaN, mobile: Number.POSITIVE_INFINITY } }),
    ).toEqual(DEFAULT_CUTOFFS);
    expect(
      resolveCutoffs({ breakpoints: { tablet: "800" } as unknown as { tablet: number } }),
    ).toEqual(DEFAULT_CUTOFFS);
  });

  it("floors fractional cutoffs", () => {
    expect(resolveCutoffs({ breakpoints: { tablet: 900.9 } }).tablet).toBe(900);
  });
});

describe("compileNodeCss", () => {
  it("emits the base rule and both media blocks in cascade order", () => {
    const css = compileNodeCss("n1", {
      base: { color: "red" },
      tablet: { color: "green" },
      mobile: { color: "blue" },
    });
    expect(css).toBe(
      [
        '[data-plenary-id="n1"] > * { color: red !important; }',
        '@media (max-width: 1024px) { [data-plenary-id="n1"] > * { color: green !important; } }',
        '@media (max-width: 640px) { [data-plenary-id="n1"] > * { color: blue !important; } }',
      ].join("\n"),
    );
  });

  it("uses the provided cutoffs", () => {
    const css = compileNodeCss(
      "n1",
      { tablet: { color: "green" } },
      { tablet: 900, mobile: 480 },
    );
    expect(css).toContain("@media (max-width: 900px)");
  });

  it("omits empty layers and returns '' when nothing survives", () => {
    expect(compileNodeCss("n1", {})).toBe("");
    expect(compileNodeCss("n1", { base: {} })).toBe("");
    expect(compileNodeCss("n1", { base: { color: "red } body { x: y" } })).toBe("");
  });

  it("kebab-cases camelCase properties and keeps custom properties", () => {
    const css = compileNodeCss("n1", {
      base: { fontSize: "16px", backgroundColor: "red", "--brand": "#4f46e5" },
    });
    expect(css).toContain("font-size: 16px !important;");
    expect(css).toContain("background-color: red !important;");
    expect(css).toContain("--brand: #4f46e5 !important;");
  });

  it("drops illegal property names", () => {
    const css = compileNodeCss("n1", {
      base: { "color;background": "red", "1weird": "x", color: "red" },
    });
    expect(css).toBe('[data-plenary-id="n1"] > * { color: red !important; }');
  });

  it("drops values carrying rule-escape or exfil sequences, whole", () => {
    const css = compileNodeCss("n1", {
      base: {
        color: "red } [data-x] { color: blue",
        padding: "1px { }",
        background: "url(x) /* sneak */",
        width: "10\\65 px",
        content: "</StyLe><script>",
        margin: "4px",
      },
    });
    expect(css).toBe('[data-plenary-id="n1"] > * { margin: 4px !important; }');
  });

  it("allows semicolons in values (data URIs)", () => {
    const css = compileNodeCss("n1", {
      base: { backgroundImage: 'url("data:image/png;base64,AAA=")' },
    });
    expect(css).toContain('background-image: url("data:image/png;base64,AAA=") !important;');
  });

  it("escapes hostile ids for the attribute selector", () => {
    const css = compileNodeCss('a"] { } evil', { base: { color: "red" } });
    // The quote is escaped, so the selector cannot be broken out of. (Braces in
    // the id stay: inside a quoted attribute string they are inert.)
    expect(css).toContain('[data-plenary-id="a\\"] { } evil"] > *');
  });
});
