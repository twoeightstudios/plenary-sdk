/**
 * Component registration — how a site declares the components (built-in and
 * custom) that its DOM tree may reference. The SDK normalizes these to the
 * server's field-definition shape before announcing them over the bridge, so the
 * console can drive its existing field inputs from a component's props.
 */

/**
 * Field types allowed as an editable prop: every content field type **except**
 * `object` and `computed`. `list` carries `fields` for repeating groups (e.g. a
 * Hero's `slides`); `tags` remains the scalar-string repeating type.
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
}

/** A named child region a component exposes for nesting other nodes. */
export interface SlotDefinition {
  /** "header", "body"; "children" for the single default slot. */
  name: string;
  label?: string;
  // allowed?: string[]  // future: restrict which components may drop here
}

/** A component the site registers so the DOM tree may reference it by `key`. */
export interface ComponentRegistration {
  /** Unique key used in the DOM ("hero"). */
  key: string;
  /** Human label for the palette ("Hero Carousel"). */
  label: string;
  /** URL or data URI for the palette. */
  icon?: string;
  /** Editable props. */
  props?: PropDefinition[];
  /** Fixed named slots (custom components: static only in v1). */
  slots?: SlotDefinition[];
  /** Palette grouping. */
  category?: string;
}
