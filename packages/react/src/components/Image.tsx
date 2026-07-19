import type { CSSProperties } from "react";
import type { MediaValue, ResolvedMedia } from "../media.js";

export interface ImageProps {
  /** A resolved media value (the renderer resolves it before render). */
  media?: ResolvedMedia | MediaValue | null;
  alt?: string;
  /** Pick a named variant URL; falls back to the original while unavailable. */
  variant?: string;
  className?: string;
  style?: CSSProperties;
}

/** An `img` sourced from a resolved media prop. Renders nothing without a URL. */
export function Image({ media, alt, variant, className, style }: ImageProps) {
  if (!media) return null;

  const variants = media.variants ?? {};
  const url = (variant && variants[variant]) || media.url;
  if (!url) return null;

  return (
    <img
      src={url}
      alt={alt ?? media.alt ?? ""}
      width={media.width}
      height={media.height}
      className={className}
      style={style}
    />
  );
}
