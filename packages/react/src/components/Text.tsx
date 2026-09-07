import { createElement, type CSSProperties, type ElementType } from "react";

export interface TextProps {
  /**
   * Plain text, or an HTML fragment as the console's rich-text editor writes it
   * (`<p>…<strong>…</strong></p><ul>…</ul>`). Markup is detected by the
   * presence of a tag.
   */
  content?: string;
  /**
   * Element/format for plain text: `p`, `h1`–`h6`, `span`, `code`, … Defaults
   * to `p`. Rich content carries its own block elements, so it always renders
   * inside a `div` (a heading or list can't legally sit inside a `<p>`).
   */
  as?: ElementType;
  className?: string;
  style?: CSSProperties;
}

/** Whether a Text block's content is an HTML fragment rather than plain text. */
export function isRichContent(content: string): boolean {
  return /<[a-z][\s\S]*>/i.test(content);
}

/** A text leaf rendered as the element named by `as`. */
export function Text({ content = "", as = "p", className, style }: TextProps) {
  if (isRichContent(content)) {
    const cls = className ? `plenary-text--rich ${className}` : "plenary-text--rich";
    return <div className={cls} style={style} dangerouslySetInnerHTML={{ __html: content }} />;
  }
  return createElement(as, { className, style }, content);
}
