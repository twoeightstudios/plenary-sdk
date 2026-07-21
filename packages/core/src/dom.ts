/**
 * The DOM node model — the serialized component tree stored in an entry's `dom`
 * field and rendered by a framework adapter (`@plenary/react`).
 *
 * Built-in and custom components are indistinguishable in the tree: every node
 * references a registered component by name. That is the whole point of
 * pre-registering the primitives.
 */

/** A single node in a Page's component tree. */
export interface PlenaryNode {
  /** Stable id minted by the console; survives reorders. The SDK never generates ids. */
  id: string;
  /** Registered component key: "box", "section", "hero", … */
  component: string;
  /**
   * Optional builder-only display name shown in the console's block tree. Not a
   * render prop — the renderer ignores it; it only persists the author's rename.
   * Absent means "use the component's human-readable name".
   */
  label?: string;
  /** Prop values as native JSON (unwrapped). */
  props: Record<string, unknown>;
  /**
   * Named child regions. Present only for components that declare slots.
   * The default slot is named `children`; Section keys its columns "0", "1", …
   */
  slots?: Record<string, PlenaryNode[]>;
}

/** The full component tree persisted in an entry's `dom` field. */
export interface PlenaryDocument {
  version: 1;
  /** Top-level nodes. */
  root: PlenaryNode[];
}
