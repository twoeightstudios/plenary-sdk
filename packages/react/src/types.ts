import type { ComponentType, ReactNode } from "react";
import type { ComponentRegistration } from "@plenary/core";
import type { PlenaryClient } from "@plenary/client";

/** A React component usable as a Plenary component (built-in or custom). */
export type PlenaryComponent = ComponentType<any>;

/** A component together with the registration that describes it to the console. */
export interface RegisteredComponent {
  registration: ComponentRegistration;
  component: PlenaryComponent;
}

/**
 * Props every non-leaf component receives. Child slots other than the default
 * `children` arrive as a record of already-rendered nodes.
 */
export interface SlotProps {
  slots?: Record<string, ReactNode>;
}

/** Context threaded through a render: the client (for media) and the registry. */
export interface RenderContext {
  client?: PlenaryClient;
}
