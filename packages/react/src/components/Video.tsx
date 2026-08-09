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
 * An HTML5 `video` sourced from a resolved media prop; the file is served
 * as uploaded (no transcoding). Without a URL it renders nothing on a
 * published page — but in the editor preview it renders a placeholder, so a
 * Video block with no media assigned can still be seen and selected.
 *
 * Editor previews render the player inert: pointer events are disabled so
 * canvas clicks select the block instead of toggling playback, and autoplay
 * is suppressed so nothing plays while editing.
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
  const url = media?.url;
  if (!url) {
    return editor ? <VideoPlaceholder className={className} style={style} /> : null;
  }

  return (
    <video
      src={url}
      poster={poster?.url || undefined}
      controls={controls}
      autoPlay={editor ? false : autoplay}
      loop={loop}
      muted={muted}
      playsInline={playsinline}
      preload={preload}
      className={className}
      style={editor ? { ...style, pointerEvents: "none" } : style}
    />
  );
}
