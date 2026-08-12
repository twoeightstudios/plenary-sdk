import { createElement, Fragment, Suspense, type ReactNode } from "react";
import {
  PlenaryNotFoundError,
  type PlenaryClient,
  type MediaDetail,
  type PublicFormDefinition,
} from "@plenary/client";
import {
  STYLE_PROP_FOR_BREAKPOINT,
  compileNodeCss,
  readNodeStyles,
  resolveCutoffs,
  type BreakpointCutoffs,
  type ComponentRegistration,
  type PlenaryDocument,
  type PlenaryNode,
} from "@plenary/core";
import { registry } from "./registry.js";
import { Placeholder } from "./components/Placeholder.js";
import { toResolvedMedia, type MediaValue } from "./media.js";
import { toResolvedForm, type FormValue } from "./form.js";
import type { RenderContext } from "./types.js";

const MEDIA_PROP_TYPES = new Set(["image", "file"]);

/** Prop keys of a registration whose values are media pointers. */
function mediaPropKeys(reg: ComponentRegistration): string[] {
  return (reg.props ?? []).filter((p) => MEDIA_PROP_TYPES.has(p.type)).map((p) => p.key);
}

/** Prop keys of a registration whose values are form pointers. */
function formPropKeys(reg: ComponentRegistration): string[] {
  return (reg.props ?? []).filter((p) => p.type === "form").map((p) => p.key);
}

function walkNodes(nodes: PlenaryNode[], visit: (n: PlenaryNode) => void): void {
  for (const node of nodes) {
    visit(node);
    if (node.slots) {
      for (const children of Object.values(node.slots)) walkNodes(children, visit);
    }
  }
}

/**
 * Batch-fetch the detail for every bare `media_id` referenced by a media-typed
 * prop, so nodes can then be rendered synchronously. Values already carrying a
 * URL, and all fetches, are skipped when there is no client.
 *
 * A 404 is reported separately from a failed fetch: it means the asset was
 * deleted while entries still point at it, and such a value must not fall back
 * to the URLs it carries (see `toResolvedMedia`).
 */
async function resolveMediaDetails(
  document: PlenaryDocument,
  client: PlenaryClient | undefined,
): Promise<{ details: Map<string, MediaDetail>; missing: Set<string> }> {
  const details = new Map<string, MediaDetail>();
  const missing = new Set<string>();
  if (!client) return { details, missing };

  const ids = new Set<string>();
  walkNodes(document.root, (node) => {
    const reg = registry.get(node.component)?.registration;
    if (!reg) return;
    for (const key of mediaPropKeys(reg)) {
      const val = node.props[key] as MediaValue | undefined;
      if (val && val.media_id && !val.url) ids.add(val.media_id);
    }
  });

  await Promise.all(
    [...ids].map(async (id) => {
      try {
        details.set(id, await client.getMedia(id));
      } catch (err) {
        // Anything else degrades to an unresolved value (e.g. a network blip).
        if (err instanceof PlenaryNotFoundError) missing.add(id);
      }
    }),
  );
  return { details, missing };
}

/**
 * Batch-fetch the render-safe definition for every form referenced by a
 * form-typed prop, so nodes can then be rendered synchronously. Values already
 * carrying a definition (the preview inlines them), and all fetches, are
 * skipped when there is no client.
 */
async function resolveFormDefinitions(
  document: PlenaryDocument,
  client: PlenaryClient | undefined,
): Promise<Map<string, PublicFormDefinition>> {
  const map = new Map<string, PublicFormDefinition>();
  if (!client) return map;

  const keys = new Set<string>();
  walkNodes(document.root, (node) => {
    const reg = registry.get(node.component)?.registration;
    if (!reg) return;
    for (const key of formPropKeys(reg)) {
      const val = node.props[key] as FormValue | undefined;
      if (val && val.form_key && val.definition === undefined) keys.add(val.form_key);
    }
  });

  await Promise.all(
    [...keys].map(async (formKey) => {
      try {
        map.set(formKey, await client.getForm(formKey));
      } catch {
        // Degrade to an unresolved value (deleted/inactive form, wrong site).
      }
    }),
  );
  return map;
}

/** Node props with media- and form-typed values replaced by their resolved shape. */
function effectiveProps(
  node: PlenaryNode,
  reg: ComponentRegistration,
  mediaDetails: Map<string, MediaDetail>,
  missingMedia: Set<string>,
  formDefinitions: Map<string, PublicFormDefinition>,
): Record<string, unknown> {
  const props: Record<string, unknown> = { ...node.props };
  // Editor styles render through the compiled per-node stylesheet, never as
  // props: an inline base style would beat the sheet's media overrides, and
  // components no longer need to do anything for styling to work.
  for (const key of Object.values(STYLE_PROP_FOR_BREAKPOINT)) delete props[key];
  for (const key of mediaPropKeys(reg)) {
    const val = props[key] as MediaValue | undefined;
    if (val) {
      props[key] = toResolvedMedia(
        val,
        val.media_id ? mediaDetails.get(val.media_id) : undefined,
        val.media_id ? missingMedia.has(val.media_id) : false,
      );
    }
  }
  for (const key of formPropKeys(reg)) {
    const val = props[key] as FormValue | undefined;
    if (val) {
      props[key] = toResolvedForm(val, val.form_key ? formDefinitions.get(val.form_key) : undefined);
    }
  }
  return props;
}

/**
 * Compile every node's style layers into one stylesheet, and remember which
 * nodes contributed — those are the nodes the published render must wrap so
 * the sheet's `[data-plenary-id] > *` selectors have something to target.
 */
function compileStyles(
  document: PlenaryDocument,
  cutoffs: BreakpointCutoffs,
): { css: string; styledIds: Set<string> } {
  const parts: string[] = [];
  const styledIds = new Set<string>();
  walkNodes(document.root, (node) => {
    const css = compileNodeCss(node.id, readNodeStyles(node.props), cutoffs);
    if (css) {
      parts.push(css);
      styledIds.add(node.id);
    }
  });
  return { css: parts.join("\n"), styledIds };
}

interface RenderOptions {
  mediaDetails: Map<string, MediaDetail>;
  /** Media ids whose asset was deleted — their values render as missing. */
  missingMedia: Set<string>;
  formDefinitions: Map<string, PublicFormDefinition>;
  /** Wrap each node with a `data-plenary-id` marker (preview-bridge mode). */
  annotate?: boolean;
  /** Nodes with compiled styles — wrapped even outside annotate mode. */
  styledIds: Set<string>;
  /**
   * Per-node remount epochs (preview-bridge mode). A bumped epoch changes the
   * node's React key, forcing its subtree to be rebuilt from the document —
   * used after in-place editing, which mutates DOM React never tracked.
   */
  remountKeys?: ReadonlyMap<string, number>;
}

/** A node's React key: its id, salted by its remount epoch when one exists. */
function nodeKey(id: string, opts: RenderOptions): string {
  const epoch = opts.remountKeys?.get(id);
  return epoch ? `${id}#${epoch}` : id;
}

/**
 * Wrap a node's element in a layout-neutral marker carrying its id. Every node
 * gets one in annotate mode (the preview bridge maps clicked DOM elements back
 * to nodes through it); on published renders only styled nodes do, since the
 * marker is what the compiled stylesheet's selectors target.
 */
function annotate(id: string, element: ReactNode, opts: RenderOptions): ReactNode {
  if (!opts.annotate && !opts.styledIds.has(id)) return element;
  return (
    <div key={nodeKey(id, opts)} data-plenary-id={id} style={{ display: "contents" }}>
      {element}
    </div>
  );
}

function renderNode(node: PlenaryNode, opts: RenderOptions): ReactNode {
  const key = nodeKey(node.id, opts);
  const found = registry.get(node.component);
  if (!found) {
    return annotate(node.id, <Placeholder key={key} component={node.component} />, opts);
  }

  const { component: Component, registration } = found;
  const props = effectiveProps(
    node,
    registration,
    opts.mediaDetails,
    opts.missingMedia,
    opts.formDefinitions,
  );
  // Annotated renders are editor previews; the flag lets components show
  // editor-only affordances (e.g. the Image empty-state placeholder) that a
  // published render must not.
  if (opts.annotate) props.editor = true;

  // The `children` slot becomes React children; every other slot is delivered
  // via a `slots` prop record of already-rendered nodes.
  let children: ReactNode;
  let slots: Record<string, ReactNode> | undefined;
  if (node.slots) {
    for (const [name, childNodes] of Object.entries(node.slots)) {
      const rendered = (
        <Fragment>{childNodes.map((child) => renderNode(child, opts))}</Fragment>
      );
      if (name === "children") children = rendered;
      else (slots ??= {})[name] = rendered;
    }
  }
  if (slots) props.slots = slots;

  return annotate(node.id, createElement(Component, { ...props, key }, children), opts);
}

export interface SyncRenderOptions {
  /** Pre-fetched media detail, keyed by media_id (empty resolves nothing). */
  mediaDetails?: Map<string, MediaDetail>;
  /** Media ids known to be deleted. The console marks preview values instead. */
  missingMedia?: Set<string>;
  /** Pre-fetched form definitions, keyed by form key (empty resolves nothing). */
  formDefinitions?: Map<string, PublicFormDefinition>;
  /** Wrap nodes with `data-plenary-id` markers (for the preview bridge). */
  annotate?: boolean;
  /** Per-node remount epochs — see RenderOptions.remountKeys. */
  remountKeys?: ReadonlyMap<string, number>;
}

/**
 * Render a document synchronously from already-resolved inputs. Used by the
 * preview bridge (client-side, no async media pass). Media props that carry a
 * URL still render; bare `media_id`s without a supplied detail stay unresolved.
 *
 * Editor styles ride along as one compiled `<style data-plenary-styles>`
 * element ahead of the tree — real media queries against the registry theme's
 * cutoffs on every render path, preview and published alike (the artboard's
 * locked device widths make them evaluate correctly in the editor). The
 * compiler's sanitizer guarantees the CSS text cannot escape the style element,
 * which is what makes the innerHTML write safe.
 */
export function renderDocumentSync(
  document: PlenaryDocument,
  opts: SyncRenderOptions = {},
): ReactNode {
  const { css, styledIds } = compileStyles(document, resolveCutoffs(registry.getTheme()));
  const renderOpts: RenderOptions = {
    mediaDetails: opts.mediaDetails ?? new Map(),
    missingMedia: opts.missingMedia ?? new Set(),
    formDefinitions: opts.formDefinitions ?? new Map(),
    annotate: opts.annotate,
    styledIds,
    remountKeys: opts.remountKeys,
  };
  return (
    <Suspense>
      {css ? <style data-plenary-styles="" dangerouslySetInnerHTML={{ __html: css }} /> : null}
      {document.root.map((node) => renderNode(node, renderOpts))}
    </Suspense>
  );
}

/**
 * Render a whole document to a React tree. Resolves media and form definitions
 * first (batched async passes), then walks the tree synchronously. Wrapped in
 * Suspense so lazy (`React.lazy` / `next/dynamic`) custom components are
 * SSR-safe.
 */
export async function renderDocument(
  document: PlenaryDocument,
  ctx: RenderContext = {},
): Promise<ReactNode> {
  const [media, formDefinitions] = await Promise.all([
    resolveMediaDetails(document, ctx.client),
    resolveFormDefinitions(document, ctx.client),
  ]);
  return renderDocumentSync(document, {
    mediaDetails: media.details,
    missingMedia: media.missing,
    formDefinitions,
  });
}

export interface PlenaryPageProps {
  document: PlenaryDocument;
  /** Client used to resolve media and form props (optional). */
  client?: PlenaryClient;
}

/** Renders a Page's `dom` tree. An async server component (SSR-friendly). */
export async function PlenaryPage({ document, client }: PlenaryPageProps): Promise<ReactNode> {
  return renderDocument(document, { client });
}
