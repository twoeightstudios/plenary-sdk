/**
 * The postMessage protocol — the contract between a site's preview bridge
 * (`@plenary/react`) and the console's page builder. These types are the single
 * source of truth every framework adapter and the console share.
 *
 * Origin discipline is the security model: the bridge ignores any message whose
 * origin is not in its configured `editorOrigins`, and the console ignores any
 * message not from the iframe's known origin. See PLAN.md § Preview bridge.
 */

import type { PropDefinition, SlotDefinition } from "./registration.js";

/** Current protocol version; negotiated in the handshake. Bumped on breaking changes. */
export const PROTOCOL_VERSION = 1;

/**
 * Drag data-transfer key for a new component dragged from the console palette.
 * The bridge reads it on `drop` over the live preview to know which component to
 * insert. Kept in sync with the console's own constant.
 */
export const DND_NEW = "application/x-plenary-new";

/** Every message on the wire is wrapped in this envelope. */
export interface PlenaryMessage<TType extends string, TPayload> {
  /** Discriminates Plenary traffic from other postMessage senders. */
  plenary: true;
  /** Protocol version of the sender. */
  v: number;
  type: TType;
  payload: TPayload;
}

/** A component as announced in the manifest (normalized from its registration). */
export interface ManifestComponent {
  /** Registration key used in the DOM ("hero"). */
  name: string;
  label: string;
  icon?: string;
  props: PropDefinition[];
  slots: SlotDefinition[];
  category?: string;
}

// --- Payloads -------------------------------------------------------------

/** `hello` — bridge announces it is ready. */
export interface HelloPayload {
  protocolVersion: number;
  sdkVersion: string;
}

/** `init` — console acks the handshake and supplies context. */
export interface InitPayload {
  entryId: string;
  modelKey: string;
  editorOrigin: string;
}

/** `manifest` — the full component catalog (built-ins + custom). */
export interface ManifestPayload {
  components: ManifestComponent[];
}

/**
 * `render` — the draft entry the bridge should render instead of the API's copy.
 * A component tree lives in `data` as a `blocks` field; the bridge renders the
 * field named by its `region`.
 */
export interface RenderPayload {
  data: Record<string, unknown>;
  locale: string;
}

/** `patch` — a targeted prop update (optimization; v1 may just re-send `render`). */
export interface PatchPayload {
  nodeId: string;
  props: Record<string, unknown>;
}

/** `select` — user clicked a node in the preview. */
export interface SelectPayload {
  nodeId: string;
}

/** `hover` — pointer moved over a node (or off all nodes). */
export interface HoverPayload {
  nodeId: string | null;
}

/**
 * `highlight` — console asks the preview to outline nodes from the sidebar.
 * Two independent channels, drawn with distinct styles: `selectedId` is the
 * block being edited (strong outline), `hoverId` is whatever the cursor is over
 * — a tree row or a preview element — (lighter outline). Either may be null.
 */
export interface HighlightPayload {
  selectedId: string | null;
  hoverId: string | null;
}

/** Where a component dropped on the live canvas should land, in tree terms. */
export type CanvasDropTarget =
  | { at: "root" }
  | { at: "before" | "after"; nodeId: string }
  | { at: "slot"; nodeId: string; slot: string };

/** `canvasDrop` — a palette component was dropped onto the rendered preview. */
export interface CanvasDropPayload {
  component: string;
  target: CanvasDropTarget;
}

// --- Messages -------------------------------------------------------------

export type HelloMessage = PlenaryMessage<"hello", HelloPayload>;
export type InitMessage = PlenaryMessage<"init", InitPayload>;
export type ManifestMessage = PlenaryMessage<"manifest", ManifestPayload>;
export type RenderMessage = PlenaryMessage<"render", RenderPayload>;
export type PatchMessage = PlenaryMessage<"patch", PatchPayload>;
export type SelectMessage = PlenaryMessage<"select", SelectPayload>;
export type HoverMessage = PlenaryMessage<"hover", HoverPayload>;
export type HighlightMessage = PlenaryMessage<"highlight", HighlightPayload>;
export type CanvasDropMessage = PlenaryMessage<"canvasDrop", CanvasDropPayload>;

/** Messages the bridge (iframe) sends up to the console. */
export type IframeToConsoleMessage =
  | HelloMessage
  | ManifestMessage
  | SelectMessage
  | HoverMessage
  | CanvasDropMessage;

/** Messages the console sends down to the bridge (iframe). */
export type ConsoleToIframeMessage =
  | InitMessage
  | RenderMessage
  | PatchMessage
  | HighlightMessage;

/** Any message in the protocol, either direction. */
export type PlenaryProtocolMessage = IframeToConsoleMessage | ConsoleToIframeMessage;

/** Maps each message `type` to its payload — useful for typed senders/handlers. */
export interface PlenaryMessagePayloads {
  hello: HelloPayload;
  init: InitPayload;
  manifest: ManifestPayload;
  render: RenderPayload;
  patch: PatchPayload;
  select: SelectPayload;
  hover: HoverPayload;
  highlight: HighlightPayload;
  canvasDrop: CanvasDropPayload;
}

/** Every protocol message `type` string. */
export type PlenaryMessageType = keyof PlenaryMessagePayloads;
