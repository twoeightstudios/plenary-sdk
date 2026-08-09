"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createClient, type ClientConfig, type PlenaryClient } from "@plenary/client";

const PlenaryClientContext = createContext<PlenaryClient | null>(null);

export interface PlenaryProviderProps {
  /** An already-created client (client-rendered apps). */
  client?: PlenaryClient;
  /**
   * Or the client config, from which the provider creates one. This is the
   * RSC-safe path: a client instance cannot cross a server/client component
   * boundary, but plain config can (the API key is a public delivery key, so
   * shipping it to the browser is by design).
   */
  config?: ClientConfig;
  children?: ReactNode;
}

/**
 * Provides a `PlenaryClient` to components that act at runtime in the browser —
 * today the built-in Form block, which submits through it. Rendering content
 * does not require the provider; only interactive blocks do.
 */
export function PlenaryProvider({ client, config, children }: PlenaryProviderProps) {
  // Keyed on config fields, not object identity — an inline config literal
  // must not rebuild the client (and re-render every consumer) each render.
  const value = useMemo(
    () => client ?? (config ? createClient(config) : null),
    [client, config?.baseUrl, config?.siteKey, config?.apiKey, config?.locale, config?.fetch],
  );
  return <PlenaryClientContext.Provider value={value}>{children}</PlenaryClientContext.Provider>;
}

/** The nearest provided client, or `null` outside a {@link PlenaryProvider}. */
export function usePlenaryClient(): PlenaryClient | null {
  return useContext(PlenaryClientContext);
}
