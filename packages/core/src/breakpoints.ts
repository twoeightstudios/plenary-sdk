/**
 * The responsive style model: three style layers per node, desktop-first.
 *
 * A node's editor styles live on its props as flat camelCase records —
 * `style` (base), `styleTablet`, `styleMobile`. `tablet` overrides `base` at
 * widths ≤ the tablet cutoff, `mobile` overrides both at ≤ the mobile cutoff;
 * overrides are per-property, not per-object.
 *
 * The compiler turns those layers into per-node CSS targeting the renderer's
 * annotation wrapper (`[data-plenary-id="…"] > *`). Every declaration is
 * emitted `!important`: editor styles were historically inline (which beats
 * all non-important site CSS), and the generated rules preserve exactly that
 * precedence while still cascading correctly among themselves — the three
 * rules share one specificity, so the later media block wins where it applies.
 */

import type { ThemeRegistration } from "./registration.js";

export type Breakpoint = "base" | "tablet" | "mobile";

export const BREAKPOINTS: readonly Breakpoint[] = ["base", "tablet", "mobile"];

/** The node prop each breakpoint's style layer is stored in. */
export const STYLE_PROP_FOR_BREAKPOINT: Record<Breakpoint, string> = {
  base: "style",
  tablet: "styleTablet",
  mobile: "styleMobile",
};

/** The `max-width` cutoffs (px) at which the override layers apply. */
export interface BreakpointCutoffs {
  tablet: number;
  mobile: number;
}

export const DEFAULT_CUTOFFS: BreakpointCutoffs = { tablet: 1024, mobile: 640 };

/** A node's three style layers; absent layer = no styles there. */
export interface NodeStyles {
  base?: Record<string, string>;
  tablet?: Record<string, string>;
  mobile?: Record<string, string>;
}

/** One flat camelCase style record, defensively narrowed from a prop value. */
function styleLayer(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, string>;
}

/** Read a node's style layers off its props. */
export function readNodeStyles(props: Record<string, unknown>): NodeStyles {
  return {
    base: styleLayer(props[STYLE_PROP_FOR_BREAKPOINT.base]),
    tablet: styleLayer(props[STYLE_PROP_FOR_BREAKPOINT.tablet]),
    mobile: styleLayer(props[STYLE_PROP_FOR_BREAKPOINT.mobile]),
  };
}

/**
 * The effective (cascaded) style at a breakpoint: base, overlaid per-property
 * by tablet (at tablet and below), then mobile (at mobile only).
 */
export function effectiveStyle(
  styles: NodeStyles,
  breakpoint: Breakpoint,
): Record<string, string> {
  const out: Record<string, string> = { ...(styles.base ?? {}) };
  if (breakpoint !== "base") Object.assign(out, styles.tablet ?? {});
  if (breakpoint === "mobile") Object.assign(out, styles.mobile ?? {});
  return out;
}

/**
 * The cutoffs a site's theme declares, defaulted and validated — a cutoff must
 * be a positive finite number of px or it falls back to the default.
 */
export function resolveCutoffs(theme: ThemeRegistration | undefined): BreakpointCutoffs {
  const declared = theme?.breakpoints;
  const pick = (value: number | undefined, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) && value > 0
      ? Math.floor(value)
      : fallback;
  return {
    tablet: pick(declared?.tablet, DEFAULT_CUTOFFS.tablet),
    mobile: pick(declared?.mobile, DEFAULT_CUTOFFS.mobile),
  };
}

// --- compilation -----------------------------------------------------------

/** camelCase style key → kebab-case CSS property. Custom properties pass through. */
function toCssName(key: string): string {
  if (key.startsWith("--")) return key;
  return key.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
}

/** A legal property name after kebab conversion: `color`, `font-size`, `--x`. */
const PROPERTY_NAME = /^(--[\w-]+|[a-z][a-z-]*)$/;

/**
 * Sequences a value may never contain: rule/selector escapes (braces,
 * backslash), comment openers, a premature `</style`, and control characters.
 * A value carrying any of them is dropped whole — no repair attempts, since a
 * "repaired" value is a value the user never wrote. `;` is allowed: it can at
 * worst add a declaration to the node's own rule, which the CSS editor permits
 * anyway, and data URIs need it.
 */
const FORBIDDEN_IN_VALUE = /[{}\\\u0000-\u001f\u007f]|\/\*|<\/style/i;

function sanitizeValue(raw: string): string | null {
  const value = raw.trim();
  return value && !FORBIDDEN_IN_VALUE.test(value) ? value : null;
}

/** One layer's declarations as CSS text; "" when nothing survives. */
function declarations(layer: Record<string, string>): string {
  const out: string[] = [];
  for (const [key, raw] of Object.entries(layer)) {
    if (typeof raw !== "string") continue;
    const property = toCssName(key.trim());
    if (!PROPERTY_NAME.test(property)) continue;
    const value = sanitizeValue(raw);
    if (value === null) continue;
    out.push(`${property}: ${value} !important;`);
  }
  return out.join(" ");
}

/** The node id, escaped for use inside a double-quoted attribute selector. */
function escapeAttr(id: string): string {
  return id.replace(/[\u0000-\u001f\u007f]/g, "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Compile one node's style layers to CSS: a base rule plus a `@media
 * (max-width)` block per override layer, in cascade order. Returns "" when no
 * declaration survives — callers skip the node entirely.
 */
export function compileNodeCss(
  id: string,
  styles: NodeStyles,
  cutoffs: BreakpointCutoffs = DEFAULT_CUTOFFS,
): string {
  const selector = `[data-plenary-id="${escapeAttr(id)}"] > *`;
  const parts: string[] = [];
  const base = styles.base ? declarations(styles.base) : "";
  if (base) parts.push(`${selector} { ${base} }`);
  const tablet = styles.tablet ? declarations(styles.tablet) : "";
  if (tablet) parts.push(`@media (max-width: ${cutoffs.tablet}px) { ${selector} { ${tablet} } }`);
  const mobile = styles.mobile ? declarations(styles.mobile) : "";
  if (mobile) parts.push(`@media (max-width: ${cutoffs.mobile}px) { ${selector} { ${mobile} } }`);
  return parts.join("\n");
}
