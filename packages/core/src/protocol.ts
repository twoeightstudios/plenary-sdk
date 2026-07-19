/**
 * The postMessage protocol — the contract between a site's preview bridge
 * (`@plenary/react`) and the console's page builder. These types are the single
 * source of truth every framework adapter and the console share.
 *
 * Origin discipline is the security model: the bridge ignores any message whose
 * origin is not in its configured `editorOrigins`, and the console ignores any
 * message not from the iframe's known origin. See PLAN.md § Preview bridge.
 */

import type { PlenaryDocument } from "./dom.js";
import type { PropDefinition, SlotDefinition } from "./registration.js";

/** Current protocol version; negotiated in the handshake. Bumped on breaking changes. */
export const PROTOCOL_VERSION = 1;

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

/** `render` — the draft entry the bridge should render instead of the API's copy. */
export interface RenderPayload {
  data: Record<string, unknown>;
  dom: PlenaryDocument;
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

/** `highlight` — console asks the preview to highlight a node from the sidebar. */
export interface HighlightPayload {
  nodeId: string | null;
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

/** Messages the bridge (iframe) sends up to the console. */
export type IframeToConsoleMessage =
  | HelloMessage
  | ManifestMessage
  | SelectMessage
  | HoverMessage;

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
}

/** Every protocol message `type` string. */
export type PlenaryMessageType = keyof PlenaryMessagePayloads;
