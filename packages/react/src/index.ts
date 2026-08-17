/**
 * @plenary/react — the DOM renderer, component registry, and built-in
 * components (Box/Section/Text/Image/Video/Form) for rendering a Page's `dom`
 * tree. Custom components register on top of the built-ins; the preview bridge
 * lives in the `./bridge` export.
 */

export {
  PlenaryPage,
  renderDocument,
  renderDocumentSync,
  type PlenaryPageProps,
  type SyncRenderOptions,
} from "./render.js";
export {
  Registry,
  registry,
  register,
  registerTheme,
  Plenary,
  getManifest,
  getTheme,
} from "./registry.js";
export { Box, type BoxProps } from "./components/Box.js";
export { Section, type SectionProps } from "./components/Section.js";
export { Text, type TextProps } from "./components/Text.js";
export { Image, type ImageProps } from "./components/Image.js";
export { Video, type VideoProps } from "./components/Video.js";
export { Form, type FormProps } from "./components/Form.js";
export { Placeholder, type PlaceholderProps } from "./components/Placeholder.js";
export {
  resolveMedia,
  toResolvedMedia,
  type MediaValue,
  type ResolvedMedia,
} from "./media.js";
export { toResolvedForm, type FormValue, type ResolvedForm } from "./form.js";
export {
  PlenaryProvider,
  usePlenaryClient,
  type PlenaryProviderProps,
} from "./context.js";
export type {
  PlenaryComponent,
  RegisteredComponent,
  RenderContext,
  SlotProps,
} from "./types.js";
