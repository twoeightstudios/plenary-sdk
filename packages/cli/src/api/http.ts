import { errorFromResponse } from "@plenary/client";
import { requireBaseUrl, type Context } from "../config.js";
import { usageError } from "../errors.js";
import { sessionAccessToken } from "../session.js";

/**
 * Which credential a request carries. A configured API key wins over a
 * stored session for content work, so a person's login never silently
 * becomes the actor of a deploy job that also has a key; a session is what
 * admin work needs, since a key can never hold admin:* capabilities.
 */
export type AuthMode = "required" | "optional" | "none" | "session";

export async function credentialHeaders(ctx: Context, mode: AuthMode): Promise<Record<string, string>> {
  if (mode === "none") return {};
  if (mode === "session") {
    const token = await sessionAccessToken(ctx);
    if (!token) throw usageError("this command needs a user session: run `plenary login`");
    return { Authorization: `Bearer ${token}` };
  }
  if (ctx.apiKey) return { "X-API-KEY": ctx.apiKey };
  const token = await sessionAccessToken(ctx);
  if (token) return { Authorization: `Bearer ${token}` };
  if (mode === "required") {
    throw usageError("no credential: pass --api-key, set PLENARY_CLI_API_KEY, or run `plenary login`");
  }
  return {};
}

export interface RequestOptions {
  /** Query parameters; undefined values are dropped. */
  query?: Record<string, string | undefined>;
  /** A JSON body. */
  body?: unknown;
  /** A multipart body; wins over `body`. */
  form?: FormData;
  headers?: Record<string, string>;
  /**
   * "required" (default) refuses to run without a credential; "optional"
   * sends one when there is one; "none" never does (the health check);
   * "session" insists on a user login (admin routes).
   */
  auth?: AuthMode;
  /** Return a non-2xx response instead of throwing its PlenaryError. */
  allowError?: boolean;
}

export interface ApiResponse<T = unknown> {
  status: number;
  ok: boolean;
  headers: Headers;
  /** The parsed JSON body, the text body for non-JSON responses, or null for 204. */
  data: T;
}

/** Turns `models` into `/api/v1/models`; a path that already starts with `/` is kept. */
export function apiPath(p: string): string {
  return p.startsWith("/") ? p : `/api/v1/${p}`;
}

export async function request<T = unknown>(
  ctx: Context,
  method: string,
  path: string,
  opts: RequestOptions = {},
): Promise<ApiResponse<T>> {
  const base = requireBaseUrl(ctx);
  const headers: Record<string, string> = { ...opts.headers, ...(await credentialHeaders(ctx, opts.auth ?? "required")) };

  const url = new URL(base + apiPath(path));
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, v);
  }

  let body: RequestInit["body"];
  if (opts.form) {
    body = opts.form;
  } else if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.body);
  }

  if (ctx.debug) ctx.io.stderr.write(`> ${method} ${url}\n`);
  const response = await ctx.io.fetch(url, { method, headers, body });
  const data = await parseBody(response);
  if (ctx.debug) ctx.io.stderr.write(`< ${response.status}\n`);

  if (!response.ok && !opts.allowError) {
    throw errorFromResponse(response.status, data);
  }
  return { status: response.status, ok: response.ok, headers: response.headers, data: data as T };
}

async function parseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const text = await response.text();
  if (text === "") return null;
  const type = response.headers.get("content-type") ?? "";
  if (type.includes("json")) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}
