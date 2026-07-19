import { createElement, type CSSProperties, type ElementType } from "react";

export interface TextProps {
  /** Plain-text content (v1). Rich text is a later enhancement. */
  content?: string;
  /** Element/format: `p`, `h1`–`h6`, `span`, `code`, … Defaults to `p`. */
  as?: ElementType;
  className?: string;
  style?: CSSProperties;
}

/** A text leaf rendered as the element named by `as`. */
export function Text({ content = "", as = "p", className, style }: TextProps) {
  return createElement(as, { className, style }, content);
}
