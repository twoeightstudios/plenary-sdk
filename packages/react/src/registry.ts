import type {
  ComponentRegistration,
  ManifestComponent,
  ThemeRegistration,
} from "@plenary/core";
import type { PlenaryComponent, RegisteredComponent } from "./types.js";
import { Box } from "./components/Box.js";
import { Section } from "./components/Section.js";
import { Text } from "./components/Text.js";
import { Image } from "./components/Image.js";
import { Video } from "./components/Video.js";
import { Form } from "./components/Form.js";

/** The built-in primitives, pre-registered so they behave like any custom component. */
const BUILTINS: { component: PlenaryComponent; registration: ComponentRegistration }[] = [
  {
    component: Box,
    registration: {
      key: "box",
      label: "Box",
      category: "Layout",
      props: [{ key: "className", type: "text" }],
      slots: [{ name: "children", label: "Content" }],
      styles: ["layout", "size", "background", "css"],
    },
  },
  {
    component: Section,
    registration: {
      key: "section",
      label: "Section",
      category: "Layout",
      // Column slots ("0"…"n-1") are dynamic, driven by `columns`, and managed
      // by the built-in — so they are not declared statically here.
      props: [
        { key: "columns", type: "number", defaultValue: 1 },
        { key: "gap", type: "number", defaultValue: 16 },
        { key: "className", type: "text" },
      ],
      styles: ["size", "background", "css"],
    },
  },
  {
    component: Text,
    registration: {
      key: "text",
      label: "Text",
      category: "Content",
      props: [
        { key: "content", type: "rich_text" },
        {
          key: "as",
          type: "select",
          defaultValue: "p",
          // Options use the server's select field-settings shape ({value,label})
          // so the console's select input can drive them directly.
          settings: {
            options: [
              { value: "p", label: "Paragraph" },
              { value: "h1", label: "Heading 1" },
              { value: "h2", label: "Heading 2" },
              { value: "h3", label: "Heading 3" },
              { value: "h4", label: "Heading 4" },
              { value: "h5", label: "Heading 5" },
              { value: "h6", label: "Heading 6" },
              { value: "span", label: "Span" },
              { value: "code", label: "Code" },
            ],
          },
        },
      ],
      styles: ["size", "typography", "css"],
    },
  },
  {
    component: Image,
    registration: {
      key: "image",
      label: "Image",
      category: "Content",
      props: [
        // Alt is a block prop (below), so the media picker shows only the
        // asset itself — not its own alt/caption sub-fields.
        { key: "media", type: "image", ui: { show_alt_caption: false } },
        { key: "alt", type: "text", ui: { label: "Alt Text" } },
        // A one-off variant spec for this placement. The server enqueues the
        // matching variant on save and hydrates `media.variant_url` on read;
        // with no dimensions set, the original renders. Labels say "output"
        // (pixels served) to keep these apart from the Styles tab's layout Size.
        { key: "width", type: "number", ui: { label: "Max Width (px)" } },
        { key: "height", type: "number", ui: { label: "Max Height (px)" } },
        { key: "quality", type: "number", ui: { label: "Quality (%)" } },
        { key: "crop", type: "boolean", ui: { label: "Crop to fill" } },
      ],
      styles: ["size", "css"],
    },
  },
  {
    component: Video,
    registration: {
      key: "video",
      label: "Video",
      category: "Content",
      props: [
        // The source file is served as uploaded — no transcoding — so the
        // picker pins to the library's video type. Alt/caption sub-fields are
        // hidden like the Image block's: the player has no use for them.
        { key: "media", type: "file", ui: { label: "Video", media_type: "video", show_alt_caption: false } },
        { key: "poster", type: "image", ui: { label: "Poster Image", show_alt_caption: false } },
        { key: "controls", type: "boolean", defaultValue: true },
        { key: "autoplay", type: "boolean", ui: { label: "Autoplay (browsers require Muted)" } },
        { key: "loop", type: "boolean" },
        { key: "muted", type: "boolean" },
        { key: "playsinline", type: "boolean", defaultValue: true, ui: { label: "Plays Inline" } },
        {
          key: "preload",
          type: "select",
          defaultValue: "metadata",
          settings: {
            options: [
              { value: "none", label: "None" },
              { value: "metadata", label: "Metadata" },
              { value: "auto", label: "Auto" },
            ],
          },
        },
      ],
      styles: ["size", "css"],
    },
  },
  {
    component: Form,
    registration: {
      key: "form",
      label: "Form",
      category: "Content",
      props: [
        { key: "form", type: "form", ui: { label: "Form" } },
        { key: "showTitle", type: "boolean", ui: { label: "Show Form Title" } },
        { key: "submitLabel", type: "text", defaultValue: "Submit", ui: { label: "Submit Button Label" } },
        {
          key: "onSuccess",
          type: "select",
          // Required: a non-required select offers an empty "None" choice,
          // which is meaningless here — the block always does one of the two.
          required: true,
          defaultValue: "message",
          ui: { label: "After Submit" },
          settings: {
            options: [
              { value: "message", label: "Show a success message" },
              { value: "redirect", label: "Redirect to a page" },
            ],
          },
        },
        {
          key: "successMessage",
          type: "text",
          defaultValue: "Thanks! Your submission has been received.",
          ui: { label: "Success Message", control: "textarea" },
          visibleWhen: { prop: "onSuccess", equals: "message" },
        },
        {
          key: "redirectUrl",
          type: "url",
          ui: { label: "Redirect URL" },
          visibleWhen: { prop: "onSuccess", equals: "redirect" },
        },
      ],
      styles: ["layout", "size", "typography", "css"],
    },
  },
];

/**
 * The module-singleton component registry. Because it is a shared module, both
 * the render path (SSR + client) and the preview bridge see the same
 * registrations — the site's registry file is imported wherever either is used.
 */
export class Registry {
  private components = new Map<string, RegisteredComponent>();
  private theme: ThemeRegistration | undefined;

  constructor() {
    for (const b of BUILTINS) this.register(b.component, b.registration);
  }

  /** Register a component (built-in or custom) under its registration key. */
  register(component: PlenaryComponent, registration: ComponentRegistration): this {
    this.components.set(registration.key, { component, registration });
    return this;
  }

  /**
   * Declare the site's design tokens. Each token mirrors a CSS custom property
   * the site's stylesheet defines (`--<name>`); the editor stores references
   * (`var(--<name>)`), so the tokens must actually exist in the site's CSS for
   * styled pages to render.
   */
  registerTheme(theme: ThemeRegistration): this {
    this.theme = theme;
    return this;
  }

  getTheme(): ThemeRegistration | undefined {
    return this.theme;
  }

  get(key: string): RegisteredComponent | undefined {
    return this.components.get(key);
  }

  all(): RegisteredComponent[] {
    return [...this.components.values()];
  }

  /** The full component manifest announced to the console over the bridge. */
  manifest(): ManifestComponent[] {
    return this.all().map(({ registration: r }) => ({
      name: r.key,
      label: r.label,
      icon: r.icon,
      props: r.props ?? [],
      slots: r.slots ?? [],
      category: r.category,
      styles: r.styles,
    }));
  }
}

export const registry = new Registry();

/** Register a component so the dom tree may reference it by key. */
export function register(component: PlenaryComponent, registration: ComponentRegistration): Registry {
  return registry.register(component, registration);
}

/** Declare the site's design tokens (see Registry.registerTheme). */
export function registerTheme(theme: ThemeRegistration): Registry {
  return registry.registerTheme(theme);
}

/** Namespace mirroring the design brief's `Plenary.register(...)` surface. */
export const Plenary = { register, registerTheme };

/** The manifest of every registered component (built-ins + custom). */
export function getManifest(): ManifestComponent[] {
  return registry.manifest();
}

/** The site's registered design tokens, if any. */
export function getTheme(): ThemeRegistration | undefined {
  return registry.getTheme();
}
