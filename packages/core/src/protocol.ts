/**
 * The postMessage protocol — the contract between a site's preview bridge
 * (`@plenary/react`) and the console's page builder. These types are the single
 * source of truth every framework adapter and the console share.
 *
 * Origin discipline is the security model: the bridge ignores any message whose
 * origin is not in its configured `editorOrigins`, and the console ignores any
 * message not from the iframe's known origin.
 */

import type {
  PropDefinition,
  SlotDefinition,
  StylePanel,
  ThemeRegistration,
} from "./registration.js";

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
  /** Style panels the component exposes; absent means none. */
  styles?: StylePanel[];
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
  /**
   * The console draws the selection and hover chrome itself, over its artboard,
   * from the boxes the bridge reports in `rects`. The bridge then stops drawing
   * its own outlines. Absent (an older console) keeps the in-frame outlines.
   */
  overlay?: boolean;
}

/** `manifest` — the full component catalog (built-ins + custom) and theme. */
export interface ManifestPayload {
  components: ManifestComponent[];
  /** The site's design tokens, when it registered any. */
  theme?: ThemeRegistration;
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

/** A node's box in the page's viewport coordinates (CSS px), as `getBoundingClientRect` reports it. */
export interface NodeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * `rects` — where the highlighted nodes currently are, for a console that draws
 * the selection chrome itself (`init.overlay`). Sent whenever either box changes
 * — a highlight, a scroll, a reflow. Null when the channel is clear or the node
 * renders no box.
 */
export interface RectsPayload {
  selected: NodeRect | null;
  hover: NodeRect | null;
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

/**
 * `canvasDragOver` / `canvasDragDrop` — where a palette drag currently is over
 * the rendered preview, in the framed page's own CSS pixel space (the console
 * has already undone the artboard's zoom).
 *
 * The console reports this rather than the page reading the drag itself: the
 * browser delivers no drag events over a cross-origin iframe — not to the frame,
 * and not to the page around it — so a preview on the customer's own origin
 * never sees the drag at all. The console catches it over its own artboard and
 * forwards the position; the bridge resolves it against the rendered DOM, which
 * only it can see, and answers `canvasDrop`.
 */
export interface CanvasDragPayload {
  x: number;
  y: number;
}

/** `canvasDragDrop` — the drag was released; carries what to insert. */
export interface CanvasDragDropPayload extends CanvasDragPayload {
  component: string;
}

/**
 * `size` — the page's full content height in CSS px, reported by the bridge on
 * load and whenever it changes. The console's artboard sizes the preview iframe
 * to it so the whole page is visible with no inner scrollbar.
 */
export interface SizePayload {
  height: number;
}

/**
 * `wheel` — a Ctrl/Cmd+wheel zoom gesture performed over the page. The iframe
 * consumes wheel events, so the bridge forwards them for the console's artboard
 * to zoom; `x`/`y` are the cursor in page (iframe-viewport) coordinates, which
 * are the artboard's unscaled frame coordinates.
 */
export interface WheelPayload {
  deltaY: number;
  x: number;
  y: number;
}

/**
 * `pan` — a middle-button drag step over the page (the hand tool). `dx`/`dy`
 * are the pointer's movement since the last step, in page coordinates.
 */
export interface PanPayload {
  dx: number;
  dy: number;
}

/**
 * `key` — an editor keyboard shortcut pressed while focus is inside the frame
 * (clicking a block focuses the iframe, so the console's own listener never
 * sees these). The bridge forwards only recognized shortcut combinations and
 * prevents their default in the frame; the console dispatches them exactly as
 * if they had been pressed on its window.
 */
export interface KeyPayload {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/**
 * `edit` — an in-place edit committed inside the frame (double-click inline
 * text editing). The bridge has already applied it to its local draft; the
 * console applies it to the real draft as one undoable step and its next
 * `render` echo matches what the frame is showing.
 */
export interface EditPayload {
  nodeId: string;
  props: Record<string, unknown>;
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
export type RectsMessage = PlenaryMessage<"rects", RectsPayload>;
export type CanvasDropMessage = PlenaryMessage<"canvasDrop", CanvasDropPayload>;
export type CanvasDragOverMessage = PlenaryMessage<"canvasDragOver", CanvasDragPayload>;
export type CanvasDragLeaveMessage = PlenaryMessage<"canvasDragLeave", Record<string, never>>;
export type CanvasDragDropMessage = PlenaryMessage<"canvasDragDrop", CanvasDragDropPayload>;
export type SizeMessage = PlenaryMessage<"size", SizePayload>;
export type WheelMessage = PlenaryMessage<"wheel", WheelPayload>;
export type PanMessage = PlenaryMessage<"pan", PanPayload>;
export type KeyMessage = PlenaryMessage<"key", KeyPayload>;
export type EditMessage = PlenaryMessage<"edit", EditPayload>;

/** Messages the bridge (iframe) sends up to the console. */
export type IframeToConsoleMessage =
  | HelloMessage
  | ManifestMessage
  | SelectMessage
  | HoverMessage
  | RectsMessage
  | CanvasDropMessage
  | SizeMessage
  | WheelMessage
  | PanMessage
  | KeyMessage
  | EditMessage;

/** Messages the console sends down to the bridge (iframe). */
export type ConsoleToIframeMessage =
  | InitMessage
  | RenderMessage
  | PatchMessage
  | HighlightMessage
  | CanvasDragOverMessage
  | CanvasDragLeaveMessage
  | CanvasDragDropMessage;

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
  rects: RectsPayload;
  canvasDrop: CanvasDropPayload;
  canvasDragOver: CanvasDragPayload;
  canvasDragLeave: Record<string, never>;
  canvasDragDrop: CanvasDragDropPayload;
  size: SizePayload;
  wheel: WheelPayload;
  pan: PanPayload;
  key: KeyPayload;
  edit: EditPayload;
}

/** Every protocol message `type` string. */
export type PlenaryMessageType = keyof PlenaryMessagePayloads;
