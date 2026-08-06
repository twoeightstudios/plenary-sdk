/**
 * Editor-origin matching — which console origins a site's preview bridge will
 * speak to. A site lists patterns; every inbound bridge message must come from
 * an origin matching one of them.
 *
 * Pattern forms:
 *
 * - Exact origin: `https://cms.example.com`, `http://localhost:5173`
 * - Subdomain wildcard: `https://*.example.com` — matches any depth of
 *   subdomain (`a.example.com`, `a.b.example.com`) but never the bare apex.
 *   `*.` is only valid as the leftmost host label.
 * - Port wildcard: `http://localhost:*` — matches any port, including none.
 *
 * The scheme is always literal (no wildcard), and a bare `*` host is not
 * supported: allowing any origin would let any page that frames the site drive
 * its preview. List the origins you trust, wildcarded no wider than a domain
 * you control.
 */

/** One parsed pattern; null when the pattern is malformed (matches nothing). */
interface ParsedPattern {
  scheme: string;
  /** Host to compare against; when `anySubdomain`, the apex the host must be under. */
  host: string;
  anySubdomain: boolean;
  /** Explicit port, "" for scheme-default, or "*" for any. */
  port: string;
}

function parsePattern(pattern: string): ParsedPattern | null {
  const match = pattern
    .trim()
    .toLowerCase()
    .match(/^([a-z][a-z0-9+.-]*):\/\/([^/:*]+|\*\.[^/:*]+)(?::(\d+|\*))?$/);
  if (!match) return null;
  const [, scheme, rawHost, port] = match;
  const anySubdomain = rawHost!.startsWith("*.");
  return {
    scheme: scheme!,
    host: anySubdomain ? rawHost!.slice(2) : rawHost!,
    anySubdomain,
    port: port ?? "",
  };
}

/**
 * True when `origin` (a browser origin string, e.g. a MessageEvent's `origin`)
 * is allowed by any of `patterns`. Malformed patterns and origins match nothing.
 *
 * Browsers normalize origins to omit scheme-default ports, so a pattern without
 * a port matches exactly the default-port origin, and an explicit port must
 * match explicitly.
 */
export function isAllowedEditorOrigin(patterns: readonly string[], origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  const scheme = url.protocol.replace(/:$/, "");
  const host = url.hostname.toLowerCase();
  const port = url.port;

  return patterns.some((pattern) => {
    const p = parsePattern(pattern);
    if (!p || p.scheme !== scheme) return false;
    if (p.port !== "*" && p.port !== port) return false;
    if (p.anySubdomain) return host !== p.host && host.endsWith("." + p.host);
    return p.host === host;
  });
}

/** True when any pattern uses a wildcard (and so cannot be a postMessage target). */
export function hasWildcardPattern(patterns: readonly string[]): boolean {
  return patterns.some((p) => p.includes("*"));
}
