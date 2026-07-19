export interface PlaceholderProps {
  component: string;
}

/**
 * Dev-visible stand-in for a dom node whose component the deployed bundle does
 * not have registered. Keeps an unknown component from crashing the render.
 */
export function Placeholder({ component }: PlaceholderProps) {
  return (
    <div
      data-plenary-unknown={component}
      style={{
        padding: "8px 12px",
        border: "1px dashed #d00",
        borderRadius: 4,
        color: "#d00",
        font: "12px/1.4 monospace",
      }}
    >
      Unknown component: <strong>{component}</strong>
    </div>
  );
}
