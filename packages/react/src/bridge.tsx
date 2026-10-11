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
  hasWildcardPattern,
  isAllowedEditorOrigin,
  type PlenaryDocument,
  type PlenaryNode,
  type ManifestPayload,
  type RenderPayload,
  type PatchPayload,
  type HighlightPayload,
  type InitPayload,
  type NodeRect,
  type RectsPayload,
  type CanvasDragDropPayload,
  type CanvasDragPayload,
  type CanvasDropPayload,
  type CanvasDropTarget,
  type SizePayload,
  type WheelPayload,
  type PanPayload,
  type KeyPayload,
  type EditPayload,
} from "@plenary/core";
import { renderDocumentSync } from "./render.js";
import { getManifest, getTheme } from "./registry.js";
import { isRichContent } from "./components/Text.js";

export interface PlenaryBridgeProps {
  /**
   * The `blocks` field on the entry this bridge previews — the key in the draft's
   * `data` whose component tree it renders. One `<PlenaryBridge>` drives one region.
   */
  region: string;
  /**
   * Console origins allowed to drive this preview; others are ignored. Each
   * entry is an exact origin (`https://cms.example.com`, `http://localhost:5173`)
   * or a pattern: `https://*.example.com` allows any subdomain (never the bare
   * apex), `http://localhost:*` allows any port — so a locally-running console
   * can drive a production site. See `isAllowedEditorOrigin` in `@plenary/core`.
   */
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

function findNodeById(nodes: PlenaryNode[], id: string): PlenaryNode | null {
  for (const node of nodes) {
    if (node.id === id) return node;
    if (node.slots) {
      for (const children of Object.values(node.slots)) {
        const hit = findNodeById(children, id);
        if (hit) return hit;
      }
    }
  }
  return null;
}

/**
 * The contenteditable mode for inline editing: `plaintext-only` where supported
 * (assigning an unsupported value to the property throws per spec), else `true`
 * — pasted markup is flattened on read either way.
 */
let editableMode: string | null = null;
function getEditableMode(): string {
  if (editableMode) return editableMode;
  const probe = document.createElement("div");
  try {
    probe.contentEditable = "plaintext-only";
    editableMode = "plaintext-only";
  } catch {
    editableMode = "true";
  }
  return editableMode;
}

/** A live inline-editing session on a text block's rendered element. */
interface EditSession {
  nodeId: string;
  el: HTMLElement;
  /** The committed content when editing began, to skip no-op edits. */
  original: string;
  onBlur: () => void;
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
  // The console draws those outlines itself (`init.overlay`): report where the
  // nodes are instead of drawing them here.
  const [overlay, setOverlay] = useState(false);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  const consoleOrigin = useRef<string | null>(null);
  // Nodes whose DOM must be rebuilt from the document on the next render (their
  // key changes), because an inline edit mutated DOM React never tracked.
  const [remountEpochs, setRemountEpochs] = useState<ReadonlyMap<string, number>>(new Map());
  const editSession = useRef<EditSession | null>(null);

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

  /** End the inline-editing session: tear down, remount the node, send the change up. */
  const endEdit = useCallback(
    (commit: boolean) => {
      const session = editSession.current;
      if (!session) return;
      editSession.current = null;
      const { nodeId, el, original, onBlur } = session;
      el.removeEventListener("blur", onBlur);
      el.removeAttribute("contenteditable");
      const text = (el.innerText ?? el.textContent ?? "").toString();
      // Rebuild the node from the document: typing left DOM state React never saw.
      setRemountEpochs((prev) => new Map(prev).set(nodeId, (prev.get(nodeId) ?? 0) + 1));
      if (!commit || text === original) return;
      // Apply locally first so the remounted node renders the new text at once;
      // the console's render echo then arrives already matching.
      setDraft((prev) => {
        if (!prev) return prev;
        const doc = prev.data[region] as PlenaryDocument | undefined;
        if (!doc) return prev;
        return { ...prev, data: { ...prev.data, [region]: patchDom(doc, nodeId, { content: text }) } };
      });
      send("edit", { nodeId, props: { content: text } } satisfies EditPayload);
    },
    [region, send],
  );

  useEffect(() => {
    if (typeof window === "undefined" || window.parent === window) return; // not framed

    // Report the page's content height so the console's artboard can size the
    // iframe to the whole page (no inner scrollbar). Sent on init and, trailing-
    // throttled, whenever the body's size changes; send() drops it until the
    // console origin is known.
    const reportSize = () => {
      send("size", { height: Math.ceil(document.documentElement.scrollHeight) } satisfies SizePayload);
    };
    let sizeTimer: ReturnType<typeof setTimeout> | null = null;
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        if (sizeTimer) return;
        sizeTimer = setTimeout(() => {
          sizeTimer = null;
          reportSize();
        }, 150);
      });
      observer.observe(document.body);
    }

    // Artboard gestures performed over the page. The iframe consumes these
    // events, so the console never sees them — forward them once connected:
    // Ctrl/Cmd+wheel becomes a zoom request (page point included so the console
    // can anchor the zoom at the cursor), and a middle-button drag becomes pan
    // steps (the hand tool). Both are prevented locally: the page must neither
    // scroll under a zoom gesture nor start autoscroll under a pan.
    const onWheelGesture = (e: WheelEvent) => {
      if (!consoleOrigin.current || !(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      send("wheel", { deltaY: e.deltaY, x: e.clientX, y: e.clientY } satisfies WheelPayload);
    };
    let panFrom: { x: number; y: number } | null = null;
    const onPanStart = (e: PointerEvent) => {
      if (!consoleOrigin.current || e.button !== 1) return;
      panFrom = { x: e.clientX, y: e.clientY };
      // Capture keeps the drag alive even when the pointer leaves the iframe.
      try {
        (e.target as Element | null)?.setPointerCapture?.(e.pointerId);
      } catch {
        /* capture is best-effort */
      }
    };
    const onPanMove = (e: PointerEvent) => {
      if (!panFrom) return;
      // The middle button was released outside our reach (e.g. over browser chrome).
      if ((e.buttons & 4) === 0) {
        panFrom = null;
        return;
      }
      send("pan", { dx: e.clientX - panFrom.x, dy: e.clientY - panFrom.y } satisfies PanPayload);
      panFrom = { x: e.clientX, y: e.clientY };
    };
    const onPanEnd = (e: PointerEvent) => {
      if (e.button === 1) panFrom = null;
    };
    // Middle-button autoscroll is a `mousedown` default, not a pointerdown one.
    const onMiddleMouseDown = (e: MouseEvent) => {
      if (consoleOrigin.current && e.button === 1) e.preventDefault();
    };
    // Editor shortcuts pressed while the frame has focus (clicking a block
    // focuses the iframe, so the console's own keydown listener never fires).
    // Forward only recognized shortcut combinations, preventing their default
    // here — the frame must not run its own native undo or save dialog.
    const onKeyDown = (e: KeyboardEvent) => {
      // Inside an inline-edit session, Escape cancels and Enter commits
      // (Shift+Enter keeps the native line break); all other keys are native
      // editing — never forwarded (the editable-target check below also holds).
      const session = editSession.current;
      if (session && session.el.contains(e.target as Node)) {
        if (e.key === "Escape") {
          e.preventDefault();
          endEdit(false);
        } else if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          endEdit(true);
        }
        return;
      }
      if (!consoleOrigin.current) return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.isContentEditable ||
          t instanceof HTMLInputElement ||
          t instanceof HTMLTextAreaElement ||
          t instanceof HTMLSelectElement)
      )
        return;
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      // A live text selection in the page keeps native copy/cut.
      if (mod && (key === "c" || key === "x") && document.getSelection()?.isCollapsed === false)
        return;
      const forward = mod
        ? ["z", "y", "s", "d", "c", "x", "v"].includes(key)
        : key === "delete" || key === "backspace";
      if (!forward) return;
      e.preventDefault();
      send("key", {
        key: e.key,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
      } satisfies KeyPayload);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("wheel", onWheelGesture, { passive: false });
    document.addEventListener("pointerdown", onPanStart);
    document.addEventListener("pointermove", onPanMove);
    document.addEventListener("pointerup", onPanEnd);
    document.addEventListener("mousedown", onMiddleMouseDown);

    const onMessage = (e: MessageEvent) => {
      if (!isAllowedEditorOrigin(editorOrigins, e.origin)) return;
      const msg = e.data as { plenary?: boolean; type?: string; payload?: unknown } | null;
      if (!msg || msg.plenary !== true) return;

      switch (msg.type) {
        case "init":
          consoleOrigin.current = e.origin;
          setActive(true);
          setOverlay((msg.payload as InitPayload | undefined)?.overlay === true);
          send(
            "manifest",
            { components: getManifest(), theme: getTheme() } satisfies ManifestPayload,
            e.origin,
          );
          reportSize();
          break;
        case "render":
          consoleOrigin.current = e.origin;
          setActive(true);
          // A draft arriving mid-edit means the console changed the document
          // (e.g. toolbar undo); it is authoritative — cancel the session.
          endEdit(false);
          setDraft(msg.payload as RenderPayload);
          break;
        case "patch": {
          endEdit(false);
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
        // A palette drag the console is tracking on our behalf. It reports the
        // pointer in our own coordinate space; resolving it against the
        // rendered DOM is something only this side can do.
        case "canvasDragOver": {
          const p = msg.payload as CanvasDragPayload;
          setDropHint(resolveDrop(p.x, p.y));
          break;
        }
        case "canvasDragLeave":
          setDropHint(null);
          break;
        case "canvasDragDrop": {
          const p = msg.payload as CanvasDragDropPayload;
          setDropHint(null);
          const { target } = resolveDrop(p.x, p.y);
          send("canvasDrop", { component: p.component, target } satisfies CanvasDropPayload, e.origin);
          break;
        }
      }
    };

    window.addEventListener("message", onMessage);
    // Announce readiness to every allowed console origin. Exact origins are
    // addressed directly; a wildcard pattern cannot be a postMessage target, so
    // when any is configured the announce also goes out with target "*". That is
    // safe for `hello` alone — it carries only version numbers — and everything
    // after it is sent strictly to the matched origin of a validated `init`.
    const hello = { protocolVersion: PROTOCOL_VERSION, sdkVersion };
    for (const origin of editorOrigins) {
      if (!origin.includes("*")) send("hello", hello, origin);
    }
    if (hasWildcardPattern(editorOrigins)) send("hello", hello, "*");
    return () => {
      window.removeEventListener("message", onMessage);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("wheel", onWheelGesture);
      document.removeEventListener("pointerdown", onPanStart);
      document.removeEventListener("pointermove", onPanMove);
      document.removeEventListener("pointerup", onPanEnd);
      document.removeEventListener("mousedown", onMiddleMouseDown);
      observer?.disconnect();
      if (sizeTimer) clearTimeout(sizeTimer);
    };
  }, [editorOrigins, sdkVersion, region, send, endEdit]);

  // For a console drawing its own selection chrome, report where the highlighted
  // nodes are. Measured every frame for the same reason the in-frame outline is
  // (scrolls, reflows, late-loading images), but sent only when a box changes.
  useEffect(() => {
    if (!overlay) return;
    let frame = 0;
    let last = "";
    const measure = () => {
      const payload: RectsPayload = { selected: measureNode(selectedId), hover: measureNode(hoverId) };
      const key = JSON.stringify(payload);
      if (key !== last) {
        last = key;
        send("rects", payload);
      }
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [overlay, selectedId, hoverId, send]);

  const beginEdit = (nodeId: string, el: HTMLElement) => {
    endEdit(true); // switching targets commits the previous session
    const onBlur = () => endEdit(true);
    el.setAttribute("contenteditable", getEditableMode());
    el.addEventListener("blur", onBlur);
    editSession.current = { nodeId, el, original: el.textContent ?? "", onBlur };
    el.focus();
  };

  const onPreviewDoubleClick = (e: ReactMouseEvent) => {
    const id = nodeIdFromEvent(e);
    if (!id || !regionDoc) return;
    // v1: inline editing is the built-in text block's plain `content` — its DOM
    // is predictably marker > element > text node. Rich (HTML) content is edited
    // in the Properties panel: the plaintext session here would flatten it.
    const node = findNodeById(regionDoc.root, id);
    if (node?.component !== "text" || isRichContent(String(node.props.content ?? ""))) return;
    const el = (e.target as HTMLElement).closest("[data-plenary-id]")
      ?.firstElementChild as HTMLElement | null;
    if (el) beginEdit(id, el);
  };

  // Native drag handling, kept for a preview served from the console's own
  // origin — the only case where the browser delivers drag events to the frame.
  // A cross-origin preview (every real deployment) gets nothing here and is
  // driven by the console's `canvasDrag*` messages above instead.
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
      onDoubleClick={onPreviewDoubleClick}
      onMouseOver={(e) => send("hover", { nodeId: nodeIdFromEvent(e) })}
      onMouseOut={() => send("hover", { nodeId: null })}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragLeave={onDragLeave}
    >
      <style data-plenary-editor="" dangerouslySetInnerHTML={{ __html: EDITOR_CSS }} />
      {regionDoc ? renderDocumentSync(regionDoc, { annotate: true, remountKeys: remountEpochs }) : null}
      {regionDoc
        ? videoControlsBadgeIds(regionDoc).map((id) => <VideoControlsBadge key={id} nodeId={id} />)
        : null}
      {selectedId && !overlay ? <HighlightOverlay nodeId={selectedId} variant="selected" /> : null}
      {hoverId && hoverId !== selectedId && !overlay ? (
        <HighlightOverlay nodeId={hoverId} variant="hover" />
      ) : null}
      {dropHint ? <DropIndicator hint={dropHint} /> : null}
    </div>
  );
}

/**
 * Editor-only styling for empty built-in layout blocks (the renderer marks them
 * `data-plenary-empty`): a diagonal hatch, a dashed bound and an "empty box"
 * pill, so whitespace reads as a block. They are also held open to an 18px
 * minimum so a block with no content and no padding can still be clicked —
 * the one place the preview's layout departs from the published page.
 *
 * Unimportant on purpose: the compiled editor styles are `!important`, so an
 * author's own min-height or position still wins. The hatch is drawn on a
 * pseudo-element, not the background, so an author's background never hides it.
 */
const EDITOR_ACCENT = "9, 142, 246"; // the console's primary
const EDITOR_CSS = `
[data-plenary-empty] > * { position: relative; min-height: 18px; }
[data-plenary-empty] > *::before {
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background: repeating-linear-gradient(-45deg, rgba(${EDITOR_ACCENT}, 0.28) 0 1px, transparent 1px 8px);
  outline: 1px dashed rgba(${EDITOR_ACCENT}, 0.6); outline-offset: -1px;
}
[data-plenary-empty] > *::after {
  position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
  padding: 1px 8px; border: 1px solid rgba(${EDITOR_ACCENT}, 0.4); border-radius: 9999px;
  background: #fff; color: rgb(${EDITOR_ACCENT});
  font: 600 10px/14px ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap;
  pointer-events: none;
}
[data-plenary-empty="box"] > *::after { content: "empty box"; }
[data-plenary-empty="section"] > *::after { content: "empty section"; }
`;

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

// An overlay is positioned in viewport coordinates, so it goes stale as soon
// as the block moves — a scroll, a resize, an image finishing loading, or an
// edit that reflows the page above it. Re-measuring every frame tracks all of
// those without enumerating them; state changes only when the box actually
// does, so a still page costs one measurement per frame and no re-render.
function nodeBox(nodeId: string): HTMLElement | null {
  const marker = document.querySelector(`[data-plenary-id="${CSS.escape(nodeId)}"]`);
  // Markers use display:contents (no box of their own), so measure the child.
  return (marker?.firstElementChild as HTMLElement | null) ?? (marker as HTMLElement | null);
}

/** A node's box for the `rects` report; null when it is absent or renders no box (display: none). */
function measureNode(nodeId: string | null): NodeRect | null {
  const el = nodeId ? nodeBox(nodeId) : null;
  if (!el || el.getClientRects().length === 0) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

function useNodeRect(nodeId: string): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      const target = nodeBox(nodeId);
      const next = target ? target.getBoundingClientRect() : null;
      setRect((prev) => (sameBox(prev, next) ? prev : next));
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [nodeId]);

  return rect;
}

function HighlightOverlay({ nodeId, variant }: { nodeId: string; variant: "selected" | "hover" }) {
  const rect = useNodeRect(nodeId);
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

/**
 * Ids of video nodes whose published player will show native controls. The
 * editor render hides them (a controls-less video lets clicks bubble to
 * selection), so the canvas draws a cosmetic badge instead — the hint that
 * the real page will have a control bar. Fidelity note: the renderer does not
 * merge registration defaults into props, so only an explicit truthy
 * `controls` counts, exactly like the published render. Media-less nodes show
 * the placeholder, which carries its own glyph — as do nodes whose asset was
 * deleted, where the published page renders no player to hint at either.
 */
function videoControlsBadgeIds(doc: PlenaryDocument): string[] {
  const ids: string[] = [];
  const walk = (nodes: PlenaryNode[]): void => {
    for (const node of nodes) {
      const media = node.props?.media as { missing?: boolean } | undefined;
      if (node.component === "video" && node.props?.controls && media && !media.missing) {
        ids.push(node.id);
      }
      for (const children of Object.values(node.slots ?? {})) walk(children);
    }
  };
  walk(doc.root);
  return ids;
}

/**
 * A miniature control-bar chip drawn over a video block's bottom-left corner.
 * Purely cosmetic (pointer-events none) and drawn outside the annotated tree,
 * so node styles and selection behavior are untouched.
 */
function VideoControlsBadge({ nodeId }: { nodeId: string }) {
  const rect = useNodeRect(nodeId);
  // On a tiny player the chip would cover the content it hints at.
  if (!rect || rect.width < 96 || rect.height < 48) return null;

  const glyph = (d: string) => (
    <svg key={d} width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={d} />
    </svg>
  );
  return (
    <div
      data-plenary-video-controls-badge=""
      style={{
        position: "fixed",
        left: rect.left + 8,
        top: rect.bottom - 26,
        display: "flex",
        alignItems: "center",
        gap: 6,
        padding: "4px 9px",
        borderRadius: 9999,
        background: "rgba(0,0,0,0.65)",
        color: "#fff",
        pointerEvents: "none",
        zIndex: 2147483646, // just under the highlight outlines
      }}
    >
      {glyph("M8 5v14l11-7z") /* play */}
      {glyph("M3 9v6h4l5 5V4L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4z") /* volume */}
      {glyph("M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z") /* fullscreen */}
    </div>
  );
}
