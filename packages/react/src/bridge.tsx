"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import {
  PROTOCOL_VERSION,
  type PlenaryDocument,
  type PlenaryNode,
  type ManifestPayload,
  type RenderPayload,
  type PatchPayload,
  type HighlightPayload,
} from "@plenary/core";
import { renderDocumentSync } from "./render.js";
import { getManifest } from "./registry.js";

export interface PlenaryBridgeProps {
  /** Console origins allowed to drive this preview. Others are ignored. */
  editorOrigins: string[];
  /** Reported to the console in the `hello` handshake. */
  sdkVersion?: string;
  /** Normal page content, rendered until a draft render takes over. */
  children?: ReactNode;
}

interface Draft {
  data: Record<string, unknown>;
  dom: PlenaryDocument;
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
 * The iframe side of live preview. Mounted by the site; inert until a valid
 * handshake from an allowed origin arrives. Once active it renders the draft the
 * console pushes over postMessage instead of the normal page, and reports
 * clicks/hovers back for block selection.
 *
 * Origin discipline is the security model: every inbound message must come from
 * an `editorOrigins` origin and carry `{ plenary: true }`.
 */
export function PlenaryBridge({ editorOrigins, sdkVersion = "0.0.0", children }: PlenaryBridgeProps) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [active, setActive] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const consoleOrigin = useRef<string | null>(null);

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
          setDraft((prev) => (prev ? { ...prev, dom: patchDom(prev.dom, p.nodeId, p.props) } : prev));
          break;
        }
        case "highlight":
          setHighlightId((msg.payload as HighlightPayload).nodeId);
          break;
      }
    };

    window.addEventListener("message", onMessage);
    // Announce readiness to every allowed console origin.
    for (const origin of editorOrigins) {
      send("hello", { protocolVersion: PROTOCOL_VERSION, sdkVersion }, origin);
    }
    return () => window.removeEventListener("message", onMessage);
  }, [editorOrigins, sdkVersion, send]);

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
    >
      {draft ? renderDocumentSync(draft.dom, { annotate: true }) : null}
      {highlightId ? <HighlightOverlay nodeId={highlightId} /> : null}
    </div>
  );
}

/** A fixed outline over the highlighted node, driven from the console sidebar. */
function HighlightOverlay({ nodeId }: { nodeId: string }) {
  const [rect, setRect] = useState<DOMRect | null>(null);

  useEffect(() => {
    const marker = document.querySelector(`[data-plenary-id="${CSS.escape(nodeId)}"]`);
    // Markers use display:contents (no box of their own), so measure the child.
    const target = (marker?.firstElementChild as HTMLElement | null) ?? (marker as HTMLElement | null);
    setRect(target ? target.getBoundingClientRect() : null);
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
        outline: "2px solid #4f46e5",
        pointerEvents: "none",
        zIndex: 2147483647,
      }}
    />
  );
}
