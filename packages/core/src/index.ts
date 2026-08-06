/**
 * @plenary/core — the shared contract for the Plenary SDK: the DOM node model,
 * component registration, prop definitions, the preview protocol, and the
 * framework-agnostic runtime pieces every adapter needs (editor-origin
 * matching, the responsive style model and its CSS compiler). Zero deps.
 */

export type { PlenaryNode, PlenaryDocument } from "./dom.js";
export { isAllowedEditorOrigin, hasWildcardPattern } from "./origins.js";
export {
  BREAKPOINTS,
  STYLE_PROP_FOR_BREAKPOINT,
  DEFAULT_CUTOFFS,
  readNodeStyles,
  effectiveStyle,
  resolveCutoffs,
  compileNodeCss,
  type Breakpoint,
  type BreakpointCutoffs,
  type NodeStyles,
} from "./breakpoints.js";
export type {
  PropFieldType,
  PropDefinition,
  SlotDefinition,
  StylePanel,
  ComponentRegistration,
  ThemeToken,
  ThemeRegistration,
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
  type SizePayload,
  type WheelPayload,
  type PanPayload,
  type KeyPayload,
  type EditPayload,
  type HelloMessage,
  type InitMessage,
  type ManifestMessage,
  type RenderMessage,
  type PatchMessage,
  type SelectMessage,
  type HoverMessage,
  type HighlightMessage,
  type CanvasDropMessage,
  type SizeMessage,
  type WheelMessage,
  type PanMessage,
  type KeyMessage,
  type EditMessage,
  type IframeToConsoleMessage,
  type ConsoleToIframeMessage,
  type PlenaryProtocolMessage,
  type PlenaryMessagePayloads,
  type PlenaryMessageType,
} from "./protocol.js";
