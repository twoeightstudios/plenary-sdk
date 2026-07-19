import type { CSSProperties, ReactNode } from "react";

export interface SectionProps {
  /** Number of columns (1–6). Drives how many index-keyed slots render. */
  columns?: number;
  gap?: number | string;
  className?: string;
  style?: CSSProperties;
  /** Index-keyed column slots: "0", "1", … delivered by the renderer. */
  slots?: Record<string, ReactNode>;
}

/**
 * The columns primitive. Renders `columns` flex cells, each showing its
 * index-keyed slot. Reducing `columns` is a builder concern (orphaned column
 * content); the renderer just renders `columns` cells.
 */
export function Section({ columns = 1, gap = 16, className, style, slots }: SectionProps) {
  const count = Math.max(1, Math.min(6, Math.floor(columns)));
  const cells: ReactNode[] = [];
  for (let i = 0; i < count; i++) {
    cells.push(
      <div key={i} data-plenary-column={i} style={{ flex: "1 1 0", minWidth: 0 }}>
        {slots?.[String(i)] ?? null}
      </div>,
    );
  }
  return (
    <div className={className} data-plenary-columns={count} style={{ display: "flex", gap, ...style }}>
      {cells}
    </div>
  );
}
