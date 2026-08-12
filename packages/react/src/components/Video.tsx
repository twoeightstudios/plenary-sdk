import type { CSSProperties } from "react";
import type { MediaValue, ResolvedMedia } from "../media.js";

export interface VideoProps {
  /** A resolved media value (the renderer resolves it before render). */
  media?: ResolvedMedia | MediaValue | null;
  /** Optional poster image, an independent media pick. */
  poster?: ResolvedMedia | MediaValue | null;
  controls?: boolean;
  autoplay?: boolean;
  loop?: boolean;
  muted?: boolean;
  playsinline?: boolean;
  preload?: "none" | "metadata" | "auto";
  className?: string;
  style?: CSSProperties;
  /** True on editor-preview renders; enables the no-media placeholder. */
  editor?: boolean;
}

/** An empty-state stand-in so a media-less Video block is visible and selectable. */
function VideoPlaceholder({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <div
      data-plenary-video-placeholder=""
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
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m10 9 5 3-5 3z" />
      </svg>
    </div>
  );
}

/**
 * The stand-in for a dangling reference — an asset deleted from the Media
 * Library while blocks still point at it. The mirror of Image's, and distinct
 * from the empty-state placeholder for the same reason: "this video is gone"
 * and "no video chosen yet" are different problems.
 */
function MissingVideoPlaceholder({
  className,
  style,
}: {
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      data-plenary-video-missing=""
      className={className}
      title="Video not found — it may have been deleted from the Media Library"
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
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="m10 9 5 3-5 3z" />
        <path d="m3 3 18 18" />
      </svg>
      <span>Video not found</span>
    </div>
  );
}

/**
 * An HTML5 `video` sourced from a resolved media prop; the file is served
 * as uploaded (no transcoding). Without a URL it renders nothing on a
 * published page — but in the editor preview it renders a placeholder, so a
 * Video block with no media assigned can still be seen and selected. A
 * reference whose asset was deleted gets its own placeholder, so the editor can
 * tell it apart from an unset one.
 *
 * A deleted *poster* needs no such handling: its URL is dropped with the rest
 * of the missing value, so the player simply renders without one.
 *
 * Editor previews render the player inert: the native controls are hidden so
 * a canvas click selects the block instead of toggling playback (a video
 * without controls ignores clicks, and the events bubble to the bridge's
 * selection handler — pointer-events must stay on, or the node would be
 * unhoverable since its annotation wrapper has no box of its own), and
 * autoplay is suppressed so nothing plays while editing.
 *
 * A replaced element renders at the file's intrinsic pixel size by default,
 * which overflows any smaller container (e.g. a section column) — so the
 * responsive default `max-width: 100%; height: auto` is baked in. The Style
 * tab still wins: its compiled sheet applies with `!important`, and explicit
 * inline `style` values override the defaults via merge order.
 */
export function Video({
  media,
  poster,
  controls,
  autoplay,
  loop,
  muted,
  playsinline,
  preload,
  className,
  style,
  editor,
}: VideoProps) {
  if (media?.missing) {
    return editor ? <MissingVideoPlaceholder className={className} style={style} /> : null;
  }

  const url = media?.url;
  if (!url) {
    return editor ? <VideoPlaceholder className={className} style={style} /> : null;
  }

  const baseStyle: CSSProperties = { maxWidth: "100%", height: "auto", ...style };

  return (
    <video
      src={url}
      poster={poster?.url || undefined}
      controls={editor ? false : controls}
      autoPlay={editor ? false : autoplay}
      loop={loop}
      muted={muted}
      playsInline={playsinline}
      preload={preload}
      className={className}
      style={baseStyle}
    />
  );
}
