import type {
  ClientConfig,
  Entry,
  ReadOptions,
  ListOptions,
  ListResult,
  PublicFormDefinition,
  FormSubmitOptions,
  FormSubmitResult,
  MediaDetail,
} from "./types.js";
import { buildReadParams, buildListParams, type QueryBase } from "./query.js";
import { errorFromResponse } from "./errors.js";

/** The content client returned by {@link createClient}. */
export interface PlenaryClient {
  /** Fetch a singleton model's entry. */
  getSingleton<TData = Record<string, unknown>>(
    modelKey: string,
    opts?: ReadOptions,
  ): Promise<Entry<TData>>;

  /** Fetch one entry of a collection/page by slug or UUID. */
  getEntry<TData = Record<string, unknown>>(
    modelKey: string,
    slugOrId: string,
    opts?: ReadOptions,
  ): Promise<Entry<TData>>;

  /** List entries of a collection/page model. */
  listEntries<TData = Record<string, unknown>>(
    modelKey: string,
    opts?: ListOptions,
  ): Promise<ListResult<TData>>;

  /**
   * Fetch a form's render-safe definition — the field list a renderer needs,
   * readable with a public delivery key.
   */
  getForm(formKey: string): Promise<PublicFormDefinition>;

  /** Submit a public form. */
  submitForm(
    formKey: string,
    data: Record<string, unknown>,
    opts?: FormSubmitOptions,
  ): Promise<FormSubmitResult>;

  /**
   * Fetch a media item's detail (URLs + variants). Requires a key that may read
   * media; a public delivery key cannot, so this is used in authoring/preview
   * contexts or by sites configured with a media-capable key.
   */
  getMedia(mediaId: string): Promise<MediaDetail>;
}

function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

export function createClient(config: ClientConfig): PlenaryClient {
  const base: QueryBase = { siteKey: config.siteKey, locale: config.locale };
  const doFetch = config.fetch ?? globalThis.fetch;

  async function request<T>(
    method: string,
    path: string,
    params: URLSearchParams,
    body?: unknown,
  ): Promise<{ data: T; response: Response }> {
    const url = `${joinUrl(config.baseUrl, path)}?${params.toString()}`;
    const headers: Record<string, string> = { "X-API-KEY": config.apiKey };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    const response = await doFetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const parsed = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) {
      throw errorFromResponse(response.status, parsed);
    }
    return { data: parsed as T, response };
  }

  return {
    async getSingleton<TData>(modelKey: string, opts: ReadOptions = {}) {
      const params = buildReadParams(base, opts);
      const { data } = await request<Entry<TData>>(
        "GET",
        `/api/v1/content/${encodeURIComponent(modelKey)}`,
        params,
      );
      return data;
    },

    async getEntry<TData>(modelKey: string, slugOrId: string, opts: ReadOptions = {}) {
      const params = buildReadParams(base, opts);
      const { data } = await request<Entry<TData>>(
        "GET",
        `/api/v1/content/${encodeURIComponent(modelKey)}/${encodeURIComponent(slugOrId)}`,
        params,
      );
      return data;
    },

    async listEntries<TData>(modelKey: string, opts: ListOptions = {}) {
      const params = buildListParams(base, opts);
      const { data, response } = await request<Entry<TData>[]>(
        "GET",
        `/api/v1/content/${encodeURIComponent(modelKey)}`,
        params,
      );
      const result: ListResult<TData> = { items: data };
      const total = response.headers.get("X-Total-Count");
      if (total !== null) result.total = Number(total);
      return result;
    },

    async getForm(formKey: string) {
      const { data } = await request<PublicFormDefinition>(
        "GET",
        `/api/v1/forms/${encodeURIComponent(formKey)}`,
        new URLSearchParams(),
      );
      return data;
    },

    async submitForm(
      formKey: string,
      data: Record<string, unknown>,
      opts: FormSubmitOptions = {},
    ) {
      const params = new URLSearchParams();
      params.set("site_key", opts.siteKey ?? base.siteKey);
      const body: Record<string, unknown> = { data };
      if (opts.website !== undefined) body.website = opts.website;
      if (opts.ts !== undefined) body.ts = opts.ts;
      const { data: result } = await request<FormSubmitResult>(
        "POST",
        `/api/v1/forms/${encodeURIComponent(formKey)}/entries`,
        params,
        body,
      );
      return result;
    },

    async getMedia(mediaId: string) {
      const { data } = await request<MediaDetail>(
        "GET",
        `/api/v1/media/${encodeURIComponent(mediaId)}`,
        new URLSearchParams(),
      );
      return data;
    },
  };
}
