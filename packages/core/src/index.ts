/**
 * @plenary/core — the shared type contract for the Plenary SDK: the DOM node
 * model, component registration, prop definitions, and the preview protocol.
 * Types only (plus the protocol version constant); zero runtime, zero deps.
 */

export type { PlenaryNode, PlenaryDocument } from "./dom.js";
export type {
  PropFieldType,
  PropDefinition,
  SlotDefinition,
  ComponentRegistration,
} from "./registration.js";
export {
  PROTOCOL_VERSION,
  DND_NEW,
  type PlenaryMessage,
  type ManifestComponent,
  type HelloPayload,
  type InitPayload,
  type ManifestPayload,
  type RenderPayload,
  type PatchPayload,
  type SelectPayload,
  type HoverPayload,
  type HighlightPayload,
  type CanvasDropTarget,
  type CanvasDropPayload,
  type HelloMessage,
  type InitMessage,
  type ManifestMessage,
  type RenderMessage,
  type PatchMessage,
  type SelectMessage,
  type HoverMessage,
  type HighlightMessage,
  type CanvasDropMessage,
  type IframeToConsoleMessage,
  type ConsoleToIframeMessage,
  type PlenaryProtocolMessage,
  type PlenaryMessagePayloads,
  type PlenaryMessageType,
} from "./protocol.js";
