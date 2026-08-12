import type { CSSProperties } from "react";
import type { MediaValue, ResolvedMedia } from "../media.js";

export interface ImageProps {
  /** A resolved media value (the renderer resolves it before render). */
  media?: ResolvedMedia | MediaValue | null;
  alt?: string;
  className?: string;
  style?: CSSProperties;
  /** True on editor-preview renders; enables the no-media placeholder. */
  editor?: boolean;
}

/** An empty-state stand-in so a media-less Image block is visible and selectable. */
function ImagePlaceholder({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <div
      data-plenary-image-placeholder=""
      className={className}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        minHeight: 120,
        border: "1px dashed #94a3b8",
        borderRadius: 4,
        background: "#f1f5f9",
        color: "#94a3b8",
        ...style,
      }}
    >
      <svg
        width="32"
        height="32"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="m21 15-5-5L5 21" />
      </svg>
    </div>
  );
}

/**
 * The stand-in for a dangling reference — an asset deleted from the Media
 * Library while blocks still point at it. Deliberately distinct from the
 * empty-state placeholder: "this image is gone" and "no image chosen yet" are
 * different problems, and only one of them is the editor's own doing.
 */
function MissingImagePlaceholder({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      data-plenary-image-missing=""
      className={className}
      title="Image not found — it may have been deleted from the Media Library"
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: 120,
        padding: 8,
        border: "1px dashed #f87171",
        borderRadius: 4,
        background: "#fef2f2",
        color: "#b91c1c",
        font: "500 12px/1.4 system-ui, sans-serif",
        textAlign: "center",
        ...style,
      }}
    >
      <svg
        width="32"
        height="32"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="M21 15l-5-5L9.5 16.5" />
        <path d="m3 3 18 18" />
      </svg>
      <span>Image not found</span>
    </div>
  );
}

/**
 * An `img` sourced from a resolved media prop. The block's one-off variant
 * (server-hydrated `variant_url`) wins over the original when present. Without
 * any URL it renders nothing on a published page — but in the editor preview it
 * renders a placeholder, so an Image block with no media assigned can still be
 * seen and selected. A reference whose asset was deleted gets its own
 * placeholder, so the editor can tell it apart from an unset one.
 */
export function Image({ media, alt, className, style, editor }: ImageProps) {
  if (media?.missing) {
    return editor ? <MissingImagePlaceholder className={className} style={style} /> : null;
  }

  const url = media?.variant_url || media?.url;
  if (!url) {
    return editor ? <ImagePlaceholder className={className} style={style} /> : null;
  }

  return (
    <img
      src={url}
      alt={alt ?? media?.alt ?? ""}
      width={media?.width}
      height={media?.height}
      className={className}
      style={style}
    />
  );
}
