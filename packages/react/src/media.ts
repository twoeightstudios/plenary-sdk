import { PlenaryNotFoundError, type PlenaryClient, type MediaDetail } from "@plenary/client";

/** The raw value an `image`/`file` prop holds in the dom: a media pointer. */
export interface MediaValue {
  media_id?: string;
  alt?: string;
  caption?: string;
  /** Present when the value was already resolved (carries a URL). */
  url?: string;
  variants?: Record<string, string>;
  /** Server-hydrated URL of the block's one-off variant spec (Image block). */
  variant_url?: string;
  width?: number;
  height?: number;
  /**
   * Set when the referenced asset no longer exists. The editor preview marks
   * values whose detail lookup 404s, so the renderer can tell a dangling
   * pointer from one it simply has not resolved yet.
   */
  missing?: boolean;
}

/** The shape a component sees after resolution. `url` is `""` when unresolved. */
export interface ResolvedMedia {
  media_id?: string;
  url: string;
  alt: string;
  variants: Record<string, string>;
  /** Server-hydrated URL of the block's one-off variant spec (Image block). */
  variant_url?: string;
  caption?: string;
  width?: number;
  height?: number;
  /** The asset this value points at was deleted — the reference is dangling. */
  missing?: boolean;
}

function readyVariants(detail: MediaDetail): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, v] of Object.entries(detail.variants ?? {})) {
    if (v.url) out[key] = v.url;
  }
  return out;
}

/** True when the value already carries a URL and needs no client fetch. */
function isResolved(value: MediaValue): value is MediaValue & { url: string } {
  return typeof value.url === "string" && value.url !== "";
}

/**
 * Merge a media prop value with its (optional) fetched detail into the resolved
 * shape a component sees. Pure and synchronous — the renderer calls it after a
 * batch media fetch. When the value is already resolved it is used as-is; when
 * no detail is available the result is unresolved (empty `url`).
 *
 * `missing` reports that the lookup found the asset gone (a 404, not a failure
 * to fetch); the value's own `missing` flag says the same thing when the
 * console resolved it. Either way every URL on the value is dropped: the server
 * derives an Image block's `variant_url` by content address, without checking
 * the asset still exists, so a stored one outlives the file it names.
 */
export function toResolvedMedia(
  value: MediaValue | null | undefined,
  detail?: MediaDetail | null,
  missing?: boolean,
): ResolvedMedia | null {
  if (!value) return null;

  if ((missing || value.missing) && value.media_id) {
    return {
      media_id: value.media_id,
      url: "",
      alt: value.alt ?? value.caption ?? "",
      variants: {},
      caption: value.caption,
      missing: true,
    };
  }

  if (isResolved(value)) {
    return {
      media_id: value.media_id,
      url: value.url,
      alt: value.alt ?? value.caption ?? "",
      variants: value.variants ?? {},
      variant_url: value.variant_url,
      caption: value.caption,
      width: value.width,
      height: value.height,
    };
  }

  if (detail) {
    return {
      media_id: detail.media_id,
      url: detail.original_url,
      alt: value.alt ?? detail.label ?? detail.description ?? "",
      variants: readyVariants(detail),
      variant_url: value.variant_url,
      caption: value.caption,
      width: detail.width,
      height: detail.height,
    };
  }

  if (value.media_id) {
    return {
      media_id: value.media_id,
      url: "",
      alt: value.alt ?? value.caption ?? "",
      variants: {},
      variant_url: value.variant_url,
      caption: value.caption,
    };
  }

  return null;
}

/**
 * Resolve a media-typed prop value to `{ url, alt, variants }`.
 *
 * - A value already carrying a `url` is used as-is — no fetch.
 * - A bare `{ media_id }` is fetched via the client. A 404 means the asset was
 *   deleted, and resolves to a `missing` value; any other failure degrades to
 *   an unresolved value (empty `url`) rather than throwing.
 * - Anything without a `media_id` or `url` resolves to `null`.
 */
export async function resolveMedia(
  value: MediaValue | null | undefined,
  client?: PlenaryClient,
): Promise<ResolvedMedia | null> {
  if (!value || isResolved(value) || !value.media_id || !client) {
    return toResolvedMedia(value);
  }
  try {
    return toResolvedMedia(value, await client.getMedia(value.media_id));
  } catch (err) {
    return toResolvedMedia(value, null, err instanceof PlenaryNotFoundError);
  }
}
