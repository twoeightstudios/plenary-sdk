import { createElement, Fragment, Suspense, type ReactNode } from "react";
import {
  PlenaryNotFoundError,
  type PlenaryClient,
  type MediaDetail,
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
import type { RenderContext } from "./types.js";

const MEDIA_PROP_TYPES = new Set(["image", "file"]);

/**
 * Props with every media value — a media-typed prop, or a media-typed sub-field
 * of a `list` prop's items (one level, as a list of groups goes) — replaced by
 * `fn`'s result. Returns the props unchanged when there is nothing to replace.
 */
function mapMediaProps(
  reg: ComponentRegistration,
  props: Record<string, unknown>,
  fn: (val: MediaValue) => unknown,
): Record<string, unknown> {
  let out = props;
  const set = (key: string, value: unknown) => {
    if (out === props) out = { ...props };
    out[key] = value;
  };
  for (const def of reg.props ?? []) {
    const val = props[def.key];
    if (MEDIA_PROP_TYPES.has(def.type)) {
      if (val) set(def.key, fn(val as MediaValue));
      continue;
    }
    const mediaFields = (def.fields ?? []).filter((f) => MEDIA_PROP_TYPES.has(f.type));
    if (def.type !== "list" || mediaFields.length === 0 || !Array.isArray(val)) continue;
    set(
      def.key,
      val.map((item) => {
        if (!item || typeof item !== "object") return item;
        const next: Record<string, unknown> = { ...item };
        for (const f of mediaFields) {
          if (next[f.key]) next[f.key] = fn(next[f.key] as MediaValue);
        }
        return next;
      }),
    );
  }
  return out;
}

function walkNodes(
  nodes: PlenaryNode[],
  visit: (n: PlenaryNode) => void,
): void {
  for (const node of nodes) {
    visit(node);
    if (node.slots) {
      for (const children of Object.values(node.slots))
        walkNodes(children, visit);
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
    mapMediaProps(reg, node.props, (val) => {
      if (val.media_id && !val.url) ids.add(val.media_id);
      return val;
    });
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

/** Node props with media-typed values replaced by their resolved shape. */
function effectiveProps(
  node: PlenaryNode,
  reg: ComponentRegistration,
  mediaDetails: Map<string, MediaDetail>,
  missingMedia: Set<string>,
): Record<string, unknown> {
  const props = mapMediaProps(reg, { ...node.props }, (val) =>
    toResolvedMedia(
      val,
      val.media_id ? mediaDetails.get(val.media_id) : undefined,
      val.media_id ? missingMedia.has(val.media_id) : false,
    ),
  );
  // Editor styles render through the compiled per-node stylesheet, never as
  // props: an inline base style would beat the sheet's media overrides, and
  // components no longer need to do anything for styling to work.
  for (const key of Object.values(STYLE_PROP_FOR_BREAKPOINT)) delete props[key];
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
function annotate(
  id: string,
  element: ReactNode,
  opts: RenderOptions,
  empty?: string,
): ReactNode {
  if (!opts.annotate && !opts.styledIds.has(id)) return element;
  return (
    <div
      key={nodeKey(id, opts)}
      data-plenary-id={id}
      data-plenary-empty={empty}
      style={{ display: "contents" }}
    >
      {element}
    </div>
  );
}

function renderNode(node: PlenaryNode, opts: RenderOptions): ReactNode {
  const key = nodeKey(node.id, opts);
  const found = registry.get(node.component);
  if (!found) {
    return annotate(
      node.id,
      <Placeholder key={key} component={node.component} />,
      opts,
    );
  }

  const { component: Component, registration } = found;
  const props = effectiveProps(
    node,
    registration,
    opts.mediaDetails,
    opts.missingMedia,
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
        <Fragment>
          {childNodes.map((child) => renderNode(child, opts))}
        </Fragment>
      );
      if (name === "children") children = rendered;
      else (slots ??= {})[name] = rendered;
    }
  }
  if (slots) props.slots = slots;

  return annotate(
    node.id,
    createElement(Component, { ...props, key }, children),
    opts,
    opts.annotate && isEmptyContainer(node) ? node.component : undefined,
  );
}

/**
 * A built-in layout block with nothing in it. Editor previews mark these
 * (`data-plenary-empty`) so the bridge can hatch them and hold them open to a
 * clickable size; custom components are left alone.
 */
function isEmptyContainer(node: PlenaryNode): boolean {
  if (node.component !== "box" && node.component !== "section") return false;
  return !Object.values(node.slots ?? {}).some((children) => children.length > 0);
}

export interface SyncRenderOptions {
  /** Pre-fetched media detail, keyed by media_id (empty resolves nothing). */
  mediaDetails?: Map<string, MediaDetail>;
  /** Media ids known to be deleted. The console marks preview values instead. */
  missingMedia?: Set<string>;
  /** Pre-fetched form definitions, keyed by form key (empty resolves nothing). */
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
  const { css, styledIds } = compileStyles(
    document,
    resolveCutoffs(registry.getTheme()),
  );
  const renderOpts: RenderOptions = {
    mediaDetails: opts.mediaDetails ?? new Map(),
    missingMedia: opts.missingMedia ?? new Set(),
    annotate: opts.annotate,
    styledIds,
    remountKeys: opts.remountKeys,
  };
  return (
    <Suspense>
      {css ? (
        <style
          data-plenary-styles=""
          dangerouslySetInnerHTML={{ __html: css }}
        />
      ) : null}
      {document.root.map((node) => renderNode(node, renderOpts))}
    </Suspense>
  );
}

/**
 * Render a whole document to a React tree. Resolves media first (one batched
 * async pass), then walks the tree synchronously. Wrapped in Suspense so lazy
 * (`React.lazy` / `next/dynamic`) custom components are SSR-safe.
 */
export async function renderDocument(
  document: PlenaryDocument,
  ctx: RenderContext = {},
): Promise<ReactNode> {
  const media = await resolveMediaDetails(document, ctx.client);
  return renderDocumentSync(document, {
    mediaDetails: media.details,
    missingMedia: media.missing,
  });
}

export interface PlenaryPageProps {
  document: PlenaryDocument;
  /** Client used to resolve media props (optional). */
  client?: PlenaryClient;
}

/** Renders a Page's `dom` tree. An async server component (SSR-friendly). */
export async function PlenaryPage({
  document,
  client,
}: PlenaryPageProps): Promise<ReactNode> {
  return renderDocument(document, { client });
}
