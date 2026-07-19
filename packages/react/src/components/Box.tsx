import { createElement, type CSSProperties, type ElementType, type ReactNode } from "react";

export interface BoxProps {
  /** Element to render. Defaults to `div`. */
  as?: ElementType;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

/** A generic styleable container with a single default `children` slot. */
export function Box({ as = "div", className, style, children }: BoxProps) {
  return createElement(as, { className, style }, children);
}
