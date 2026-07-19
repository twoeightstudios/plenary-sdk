import { createElement, Fragment, Suspense, type ReactNode } from "react";
import type { PlenaryClient, MediaDetail } from "@plenary/client";
import type { ComponentRegistration, PlenaryDocument, PlenaryNode } from "@plenary/core";
import { registry } from "./registry.js";
import { Placeholder } from "./components/Placeholder.js";
import { toResolvedMedia, type MediaValue } from "./media.js";
import type { RenderContext } from "./types.js";

const MEDIA_PROP_TYPES = new Set(["image", "file"]);

/** Prop keys of a registration whose values are media pointers. */
function mediaPropKeys(reg: ComponentRegistration): string[] {
  return (reg.props ?? []).filter((p) => MEDIA_PROP_TYPES.has(p.type)).map((p) => p.key);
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
 */
async function resolveMediaDetails(
  document: PlenaryDocument,
  client: PlenaryClient | undefined,
): Promise<Map<string, MediaDetail>> {
  const map = new Map<string, MediaDetail>();
  if (!client) return map;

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
        map.set(id, await client.getMedia(id));
      } catch {
        // Degrade to an unresolved value (e.g. a public key may not read media).
      }
    }),
  );
  return map;
}

/** Node props with media-typed values replaced by their resolved shape. */
function effectiveProps(
  node: PlenaryNode,
  reg: ComponentRegistration,
  mediaDetails: Map<string, MediaDetail>,
): Record<string, unknown> {
  const props: Record<string, unknown> = { ...node.props };
  for (const key of mediaPropKeys(reg)) {
    const val = props[key] as MediaValue | undefined;
    if (val) {
      props[key] = toResolvedMedia(val, val.media_id ? mediaDetails.get(val.media_id) : undefined);
    }
  }
  return props;
}

interface RenderOptions {
  mediaDetails: Map<string, MediaDetail>;
  /** Wrap each node with a `data-plenary-id` marker (preview-bridge mode). */
  annotate?: boolean;
}

/**
 * In annotate mode, wrap a node's element in a layout-neutral marker carrying its
 * id, so the preview bridge can map a clicked DOM element back to its node.
 */
function annotate(id: string, element: ReactNode, opts: RenderOptions): ReactNode {
  if (!opts.annotate) return element;
  return (
    <div key={id} data-plenary-id={id} style={{ display: "contents" }}>
      {element}
    </div>
  );
}

function renderNode(node: PlenaryNode, opts: RenderOptions): ReactNode {
  const found = registry.get(node.component);
  if (!found) {
    return annotate(node.id, <Placeholder key={node.id} component={node.component} />, opts);
  }

  const { component: Component, registration } = found;
  const props = effectiveProps(node, registration, opts.mediaDetails);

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

  return annotate(node.id, createElement(Component, { ...props, key: node.id }, children), opts);
}

export interface SyncRenderOptions {
  /** Pre-fetched media detail, keyed by media_id (empty resolves nothing). */
  mediaDetails?: Map<string, MediaDetail>;
  /** Wrap nodes with `data-plenary-id` markers (for the preview bridge). */
  annotate?: boolean;
}

/**
 * Render a document synchronously from already-resolved inputs. Used by the
 * preview bridge (client-side, no async media pass). Media props that carry a
 * URL still render; bare `media_id`s without a supplied detail stay unresolved.
 */
export function renderDocumentSync(
  document: PlenaryDocument,
  opts: SyncRenderOptions = {},
): ReactNode {
  const renderOpts: RenderOptions = {
    mediaDetails: opts.mediaDetails ?? new Map(),
    annotate: opts.annotate,
  };
  return <Suspense>{document.root.map((node) => renderNode(node, renderOpts))}</Suspense>;
}

/**
 * Render a whole document to a React tree. Resolves media first (a batched
 * async pass), then walks the tree synchronously. Wrapped in Suspense so lazy
 * (`React.lazy` / `next/dynamic`) custom components are SSR-safe.
 */
export async function renderDocument(
  document: PlenaryDocument,
  ctx: RenderContext = {},
): Promise<ReactNode> {
  const mediaDetails = await resolveMediaDetails(document, ctx.client);
  return renderDocumentSync(document, { mediaDetails });
}

export interface PlenaryPageProps {
  document: PlenaryDocument;
  /** Client used to resolve media props (optional). */
  client?: PlenaryClient;
}

/** Renders a Page's `dom` tree. An async server component (SSR-friendly). */
export async function PlenaryPage({ document, client }: PlenaryPageProps): Promise<ReactNode> {
  return renderDocument(document, { client });
}
