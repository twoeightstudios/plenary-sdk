import { errorFromResponse } from "@plenary/client";
import { requireApiKey, requireBaseUrl, type Context } from "../config.js";

export interface RequestOptions {
  /** Query parameters; undefined values are dropped. */
  query?: Record<string, string | undefined>;
  /** A JSON body. */
  body?: unknown;
  /** A multipart body; wins over `body`. */
  form?: FormData;
  headers?: Record<string, string>;
  /**
   * "required" (default) refuses to run without a key; "optional" sends one
   * when present; "none" never sends one (the health check).
   */
  auth?: "required" | "optional" | "none";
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
  const auth = opts.auth ?? "required";
  const headers: Record<string, string> = { ...opts.headers };
  if (auth === "required") headers["X-API-KEY"] = requireApiKey(ctx);
  else if (auth === "optional" && ctx.apiKey) headers["X-API-KEY"] = ctx.apiKey;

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
