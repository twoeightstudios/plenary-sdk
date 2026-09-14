import { createClient, type PlenaryClient } from "@plenary/client";
import { requireBaseUrl, type Context } from "../config.js";
import { credentialHeaders, request } from "../api/http.js";
import { usageError } from "../errors.js";

interface Site {
  key: string;
  default_locale: string;
}

export function requireSiteKey(ctx: Context): string {
  if (!ctx.siteKey) {
    throw usageError("no site key: pass --site, set PLENARY_SITE_KEY, or set siteKey in plenary.json");
  }
  return ctx.siteKey;
}

/**
 * The locale every content read states. When none is configured it is the
 * site's default, which every authenticated principal may look up.
 */
export async function resolveLocale(ctx: Context, siteKey: string): Promise<string> {
  if (ctx.locale) return ctx.locale;
  const sites = await request<Site[]>(ctx, "GET", "sites");
  const site = sites.data.find((s) => s.key === siteKey);
  if (!site) throw usageError(`site "${siteKey}" not found on the instance`);
  return site.default_locale;
}

/**
 * A @plenary/client for this run: the content reads go through it. The
 * client only knows how to send an API key, so with a session instead the
 * fetch it is given swaps the key header for the bearer token.
 */
export async function contentClient(ctx: Context): Promise<PlenaryClient> {
  const siteKey = requireSiteKey(ctx);
  const baseUrl = requireBaseUrl(ctx);
  const auth = await credentialHeaders(ctx, "required");
  const apiKey = auth["X-API-KEY"] ?? "";
  const fetch: typeof globalThis.fetch = apiKey
    ? ctx.io.fetch
    : (input, init = {}) => {
        const headers = new Headers(init.headers);
        headers.delete("X-API-KEY");
        for (const [k, v] of Object.entries(auth)) headers.set(k, v);
        return ctx.io.fetch(input, { ...init, headers });
      };
  return createClient({ baseUrl, siteKey, apiKey, locale: await resolveLocale(ctx, siteKey), fetch });
}
