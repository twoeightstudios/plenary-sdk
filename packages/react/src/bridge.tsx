"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  PROTOCOL_VERSION,
  DND_NEW,
  type PlenaryDocument,
  type PlenaryNode,
  type ManifestPayload,
  type RenderPayload,
  type PatchPayload,
  type HighlightPayload,
  type CanvasDropPayload,
  type CanvasDropTarget,
} from "@plenary/core";
import { renderDocumentSync } from "./render.js";
import { getManifest } from "./registry.js";

export interface PlenaryBridgeProps {
  /**
   * The `blocks` field on the entry this bridge previews — the key in the draft's
   * `data` whose component tree it renders. One `<PlenaryBridge>` drives one region.
   */
  region: string;
  /** Console origins allowed to drive this preview. Others are ignored. */
  editorOrigins: string[];
  /** Reported to the console in the `hello` handshake. */
  sdkVersion?: string;
  /** Normal page content, rendered until a draft render takes over. */
  children?: ReactNode;
}

interface Draft {
  data: Record<string, unknown>;
  locale: string;
}

/** Return a new document with `propsPatch` merged into the node with `nodeId`. */
function patchDom(
  doc: PlenaryDocument,
  nodeId: string,
  propsPatch: Record<string, unknown>,
): PlenaryDocument {
  const patch = (nodes: PlenaryNode[]): PlenaryNode[] =>
    nodes.map((node) => {
      let next = node;
      if (node.id === nodeId) next = { ...next, props: { ...next.props, ...propsPatch } };
      if (next.slots) {
        const slots: Record<string, PlenaryNode[]> = {};
        for (const [name, children] of Object.entries(next.slots)) slots[name] = patch(children);
        next = { ...next, slots };
      }
      return next;
    });
  return { ...doc, root: patch(doc.root) };
}

function nodeIdFromEvent(e: ReactMouseEvent): string | null {
  const el = (e.target as HTMLElement | null)?.closest?.("[data-plenary-id]");
  return el?.getAttribute("data-plenary-id") ?? null;
}

/**
 * Keep the framed page from navigating away from the entry being edited. While
 * `locked`, link clicks and form submits inside the frame are cancelled — but
 * nothing else is: the listeners run in the capture phase and only call
 * `preventDefault()`, never `stopPropagation()`, so the bridge's own click/hover
 * selection (and any other event the SDK relies on) still fire normally.
 *
 * Toggleable by design: pass `false` and the lock lifts. It is tied to the
 * active preview today; when the console later lets the user browse their own
 * site and resolves the entry from the preview URL, that mode would drive this
 * flag (over the protocol) instead of blocking outright.
 */
function useNavigationLock(locked: boolean) {
  useEffect(() => {
    if (!locked || typeof document === "undefined") return;
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element | null)?.closest?.("a[href]")) e.preventDefault();
    };
    const onSubmit = (e: Event) => e.preventDefault();
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, [locked]);
}

interface DropHint {
  target: CanvasDropTarget;
  /** Viewport rect of the reference element, for drawing the indicator. */
  rect: DOMRect | null;
  mode: "before" | "after" | "into";
}

/**
 * Resolve a pointer position over the rendered preview to a tree drop target:
 * before/after the block under the cursor, into an empty Section column, or the
 * region root. Uses the `data-plenary-id` / `data-plenary-column` annotations the
 * renderer emits.
 */
function resolveDrop(x: number, y: number): DropHint {
  const root = document.querySelector("[data-plenary-preview]");
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (!root || !el || !root.contains(el)) {
    return { target: { at: "root" }, rect: root?.getBoundingClientRect() ?? null, mode: "after" };
  }
  const marker = el.closest("[data-plenary-id]") as HTMLElement | null;
  const column = el.closest("[data-plenary-column]") as HTMLElement | null;

  // Empty column space: the nearest block marker is the Section (an ancestor of
  // the column), not a child inside it → drop into that column's slot.
  if (column && (!marker || !column.contains(marker))) {
    const sectionId = column.closest("[data-plenary-id]")?.getAttribute("data-plenary-id");
    const slot = column.getAttribute("data-plenary-column");
    if (sectionId && slot != null) {
      return { target: { at: "slot", nodeId: sectionId, slot }, rect: column.getBoundingClientRect(), mode: "into" };
    }
  }

  if (marker) {
    const id = marker.getAttribute("data-plenary-id")!;
    // Markers use display:contents (no box); measure the rendered child.
    const box = (marker.firstElementChild as HTMLElement | null) ?? marker;
    const rect = box.getBoundingClientRect();
    const after = y > rect.top + rect.height / 2;
    return { target: { at: after ? "after" : "before", nodeId: id }, rect, mode: after ? "after" : "before" };
  }

  return { target: { at: "root" }, rect: root.getBoundingClientRect(), mode: "after" };
}

/**
 * The iframe side of live preview. Mounted by the site; inert until a valid
 * handshake from an allowed origin arrives. Once active it renders the draft the
 * console pushes over postMessage instead of the normal page, and reports
 * clicks/hovers back for block selection.
 *
 * Origin discipline is the security model: every inbound message must come from
 * an `editorOrigins` origin and carry `{ plenary: true }`.
 */
export function PlenaryBridge({
  region,
  editorOrigins,
  sdkVersion = "0.0.0",
  children,
}: PlenaryBridgeProps) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [active, setActive] = useState(false);
  // Two outline channels the console drives independently: the selected block and
  // whatever is hovered (a tree row or a preview element). Drawn with distinct styles.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  const consoleOrigin = useRef<string | null>(null);

  // While the console is driving the preview, don't let a stray link or form
  // submit navigate the frame off the entry being edited.
  useNavigationLock(active);

  // The component tree this bridge renders: the `region` blocks field of the draft.
  const regionDoc = draft ? (draft.data[region] as PlenaryDocument | undefined) : undefined;

  const send = useCallback((type: string, payload: unknown, origin?: string) => {
    const target = origin ?? consoleOrigin.current;
    if (typeof window === "undefined" || !target) return;
    window.parent.postMessage({ plenary: true, v: PROTOCOL_VERSION, type, payload }, target);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || window.parent === window) return; // not framed

    const onMessage = (e: MessageEvent) => {
      if (!editorOrigins.includes(e.origin)) return;
      const msg = e.data as { plenary?: boolean; type?: string; payload?: unknown } | null;
      if (!msg || msg.plenary !== true) return;

      switch (msg.type) {
        case "init":
          consoleOrigin.current = e.origin;
          setActive(true);
          send("manifest", { components: getManifest() } satisfies ManifestPayload, e.origin);
          break;
        case "render":
          consoleOrigin.current = e.origin;
          setActive(true);
          setDraft(msg.payload as RenderPayload);
          break;
        case "patch": {
          const p = msg.payload as PatchPayload;
          setDraft((prev) => {
            if (!prev) return prev;
            const doc = prev.data[region] as PlenaryDocument | undefined;
            if (!doc) return prev;
            return { ...prev, data: { ...prev.data, [region]: patchDom(doc, p.nodeId, p.props) } };
          });
          break;
        }
        case "highlight": {
          const p = msg.payload as HighlightPayload;
          setSelectedId(p.selectedId);
          setHoverId(p.hoverId);
          break;
        }
      }
    };

    window.addEventListener("message", onMessage);
    // Announce readiness to every allowed console origin.
    for (const origin of editorOrigins) {
      send("hello", { protocolVersion: PROTOCOL_VERSION, sdkVersion }, origin);
    }
    return () => window.removeEventListener("message", onMessage);
  }, [editorOrigins, sdkVersion, region, send]);

  const isPaletteDrag = (e: ReactDragEvent) => e.dataTransfer.types.includes(DND_NEW);

  const onDragOver = (e: ReactDragEvent) => {
    if (!isPaletteDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDropHint(resolveDrop(e.clientX, e.clientY));
  };
  const onDrop = (e: ReactDragEvent) => {
    if (!isPaletteDrag(e)) return;
    e.preventDefault();
    const component = e.dataTransfer.getData(DND_NEW);
    const { target } = resolveDrop(e.clientX, e.clientY);
    if (component) send("canvasDrop", { component, target } satisfies CanvasDropPayload);
    setDropHint(null);
  };
  const onDragLeave = (e: ReactDragEvent) => {
    // Clear only when the pointer leaves the preview root entirely.
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropHint(null);
  };

  if (!active) return <>{children}</>;

  return (
    <div
      data-plenary-preview=""
      onClick={(e) => {
        const id = nodeIdFromEvent(e);
        if (id) send("select", { nodeId: id });
      }}
      onMouseOver={(e) => send("hover", { nodeId: nodeIdFromEvent(e) })}
      onMouseOut={() => send("hover", { nodeId: null })}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragLeave={onDragLeave}
    >
      {regionDoc ? renderDocumentSync(regionDoc, { annotate: true }) : null}
      {selectedId ? <HighlightOverlay nodeId={selectedId} variant="selected" /> : null}
      {hoverId && hoverId !== selectedId ? (
        <HighlightOverlay nodeId={hoverId} variant="hover" />
      ) : null}
      {dropHint ? <DropIndicator hint={dropHint} /> : null}
    </div>
  );
}

/** The live insertion indicator drawn over the canvas while dragging a component. */
function DropIndicator({ hint }: { hint: DropHint }) {
  if (!hint.rect) return null;
  const { rect, mode } = hint;
  const base: CSSProperties = { position: "fixed", pointerEvents: "none", zIndex: 2147483647 };
  if (mode === "into") {
    return (
      <div
        style={{
          ...base,
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          outline: "2px dashed #4f46e5",
          outlineOffset: "-2px",
          background: "rgba(79,70,229,0.06)",
        }}
      />
    );
  }
  const y = mode === "before" ? rect.top : rect.bottom;
  return (
    <div style={{ ...base, left: rect.left, top: y - 1, width: rect.width, height: 2, background: "#4f46e5" }} />
  );
}

function sameBox(a: DOMRect | null, b: DOMRect | null): boolean {
  if (!a || !b) return a === b;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}

/**
 * A fixed outline over a highlighted node, driven from the console sidebar. The
 * `selected` variant marks the block being edited (thick, solid, saturated); the
 * `hover` variant marks whatever the cursor is over (thinner, dashed, lighter) so
 * the two read as clearly different states.
 */
const OUTLINE_STYLE: Record<"selected" | "hover", CSSProperties> = {
  selected: { outline: "2px solid #4f46e5" },
  hover: { outline: "1px dashed #818cf8" },
};

function HighlightOverlay({ nodeId, variant }: { nodeId: string; variant: "selected" | "hover" }) {
  const [rect, setRect] = useState<DOMRect | null>(null);

  // The outline is positioned in viewport coordinates, so it goes stale as soon
  // as the block moves — a scroll, a resize, an image finishing loading, or an
  // edit that reflows the page above it. Re-measuring every frame tracks all of
  // those without enumerating them; state changes only when the box actually
  // does, so a still page costs one measurement per frame and no re-render.
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      const marker = document.querySelector(`[data-plenary-id="${CSS.escape(nodeId)}"]`);
      // Markers use display:contents (no box of their own), so measure the child.
      const target = (marker?.firstElementChild as HTMLElement | null) ?? (marker as HTMLElement | null);
      const next = target ? target.getBoundingClientRect() : null;
      setRect((prev) => (sameBox(prev, next) ? prev : next));
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [nodeId]);

  if (!rect) return null;
  return (
    <div
      style={{
        position: "fixed",
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        ...OUTLINE_STYLE[variant],
        pointerEvents: "none",
        zIndex: 2147483647,
      }}
    />
  );
}
