import { createClient, type PlenaryClient } from "@plenary/client";
import { requireApiKey, requireBaseUrl, type Context } from "../config.js";
import { request } from "../api/http.js";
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

/** A @plenary/client for this run: the content reads go through it. */
export async function contentClient(ctx: Context): Promise<PlenaryClient> {
  const siteKey = requireSiteKey(ctx);
  return createClient({
    baseUrl: requireBaseUrl(ctx),
    siteKey,
    apiKey: requireApiKey(ctx),
    locale: await resolveLocale(ctx, siteKey),
    fetch: ctx.io.fetch,
  });
}
