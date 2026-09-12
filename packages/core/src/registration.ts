/**
 * Component registration — how a site declares the components (built-in and
 * custom) that its DOM tree may reference. The SDK normalizes these to the
 * server's field-definition shape before announcing them over the bridge, so the
 * console can drive its existing field inputs from a component's props.
 */

/**
 * Field types allowed as an editable prop: every content field type **except**
 * `object` and `computed`. `list` carries `fields` for repeating groups (e.g. a
 * Hero's `slides`); `tags` remains the scalar-string repeating type. `form` is
 * builder-only (not a content field type): a picker of the site's forms, whose
 * value is `{ form_key }` and which the renderer resolves to a definition.
 */
export type PropFieldType =
  | "text"
  | "rich_text"
  | "number"
  | "boolean"
  | "date"
  | "time"
  | "datetime"
  | "json"
  | "image"
  | "file"
  | "reference"
  | "email"
  | "url"
  | "select"
  | "multi_select"
  | "list"
  | "tags";

/** An editable prop, a friendlier shorthand over the server's field definition. */
export interface PropDefinition {
  key: string;
  type: PropFieldType;
  required?: boolean;
  defaultValue?: unknown;
  /** Sub-fields for a `list` of groups (e.g. Hero's `slides`). */
  fields?: PropDefinition[];
  /** Maps to field `settings` (select options, min/max, …). */
  settings?: Record<string, unknown>;
  /** Maps to field-ui config (widget, placeholder, …). */
  ui?: Record<string, unknown>;
  /**
   * Show this prop's input only while a sibling prop equals a value (exact
   * equality). Purely a Properties-tab affordance — the prop still exists on
   * the node and still reaches the component.
   */
  visibleWhen?: { prop: string; equals: unknown };
}

/** A named child region a component exposes for nesting other nodes. */
export interface SlotDefinition {
  /** "header", "body"; "children" for the single default slot. */
  name: string;
  label?: string;
  // allowed?: string[]  // future: restrict which components may drop here
}

/**
 * The style-editor panels a component can expose. Declaring them is a contract:
 * the component applies the editor's `style` prop (a React `CSSProperties`
 * object) to its root element, so what the panels edit actually renders.
 */
export type StylePanel = "layout" | "size" | "background" | "typography" | "css";

/**
 * One design token: a named value the site's stylesheet exposes as a CSS custom
 * property (`--<name>`). The editor's style controls offer tokens first and
 * store references (`var(--<name>)`), so a theme change reflows every page that
 * used the token; `value` is only the editor's preview of what the site
 * currently resolves it to.
 */
export interface ThemeToken {
  /** Custom property name without the leading `--` ("brand-primary"). */
  name: string;
  /** The resolved value, for editor previews ("#4f46e5", "Inter, sans-serif"). */
  value: string;
  /** Human label for pickers; defaults to the name. */
  label?: string;
}

/** The design tokens a site offers the editor's style controls. */
export interface ThemeRegistration {
  /** Color tokens (color / background / border pickers). */
  colors?: ThemeToken[];
  /** Font stack tokens (the typography panel's font picker). */
  fonts?: ThemeToken[];
  /**
   * `max-width` cutoffs (px) for the responsive style breakpoints; defaults
   * tablet 1024 / mobile 640. The SDK compiles the editor's per-breakpoint
   * styles against these, so they should agree with the site's own stylesheet.
   */
  breakpoints?: { tablet?: number; mobile?: number };
}

/** A component the site registers so the DOM tree may reference it by `key`. */
export interface ComponentRegistration {
  /** Unique key used in the DOM ("hero"). */
  key: string;
  /** Human label for the palette ("Hero Carousel"). */
  label: string;
  /**
   * Palette glyph: an image URL, a data URI (e.g. base64 PNG), or inline SVG
   * markup (`<svg …>…</svg>`). Rendered small and monochrome on a tinted tile,
   * so a single-color icon reads best.
   */
  icon?: string;
  /** Editable props. */
  props?: PropDefinition[];
  /** Fixed named slots (custom components: static only in v1). */
  slots?: SlotDefinition[];
  /** Palette grouping. */
  category?: string;
  /**
   * Style panels the editor offers for this component. Declaring any panel is a
   * promise to apply the editor's `style` prop to the component's root element.
   * Omitted (or empty) means the component exposes no style controls — a
   * legitimate choice for a locked-down component.
   */
  styles?: StylePanel[];
}
