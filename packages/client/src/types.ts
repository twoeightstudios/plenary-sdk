
/** Configuration for {@link createClient}. */
export interface ClientConfig {
  /** CMS origin, e.g. "https://cms.example.com". No trailing `/api/v1`. */
  baseUrl: string;
  /** Site to read from; sent as `?site_key=`. */
  siteKey: string;
  /** Public delivery API key; sent as the `X-API-KEY` header. */
  apiKey: string;
  /** Default locale, always sent as `?locale=`. */
  locale: string;
  /** Optional fetch implementation (defaults to global `fetch`). */
  fetch?: typeof fetch;
}

/** Options for {@link PlenaryClient.graphql}. */
export interface GraphQLOptions {
  /** The operation to run when the document holds several. */
  operationName?: string;
  /**
   * Cache tags for the request, sent as `next.tags` on the fetch call. A
   * GraphQL read names no single model in its URL, so `createTaggedFetch`
   * does not tag it; name the tags here instead.
   */
  tags?: string[];
}

/** A content entry. `data` is generic so consumers can type their fields. */
export interface Entry<TData = Record<string, unknown>> {
  id: string;
  site_key: string;
  model_key: string;
  slug: string | null;
  locale: string | null;
  title: string | null;
  status: string;
  published_at: string | null;
  publish_at: string | null;
  unpublish_at: string | null;
  created_at: string;
  updated_at: string;
  /**
   * Content folder placement. `folder_id` is the containing folder (null at the
   * model root); `path` is that folder's directory path ("/" at the root), and
   * excludes the entry's own slug. Shared across an entry's translations. Route
   * on both `path` and `slug`.
   */
  folder_id: string | null;
  path: string;
  /** Field values keyed by field key; a `blocks` field holds a component tree. */
  data: TData;
  /**
   * Changes saved to a published entry that are not live yet, or null (absent
   * on a read through a public key). `data` and `slug` stay the live copy
   * until the entry is published again. A public key flagged `include_drafts`
   * reads the pending content in `data` and `slug` instead and never sees
   * this key.
   */
  draft?: EntryDraft | null;
  /**
   * Metres from the point a `$near` query named to this entry's point. Present
   * only on the results of such a query.
   */
  distance?: number;
}

/** The pending changes on a published entry: the content a publish would make live. */
export interface EntryDraft<TData = Record<string, unknown>> {
  data: TData;
  slug: string | null;
  updated_at: string;
}

/** Comparison operators supported by `where:` and filter trees. */
export interface WhereCondition {
  $eq?: unknown;
  $ne?: unknown;
  $lt?: unknown;
  $lte?: unknown;
  $gt?: unknown;
  $gte?: unknown;
  /** Value is in the set. */
  $in?: unknown[];
  /** Value is not in the set. */
  $nin?: unknown[];
  /** Case-sensitive substring/pattern match. */
  $like?: string;
  /** Case-insensitive substring/pattern match. */
  $ilike?: string;
  /** Whether the value is null. */
  $is_null?: boolean;
  /** `path` only: the folder and everything beneath it (`/blog` matches `/blog/campaigns`). */
  $under?: string;
  /**
   * `address` fields only: entries whose point lies within the circle. Results
   * come back nearest first unless a `sort` is given, each with its `distance`.
   */
  $near?: GeoNear;
}

/** A circle on the globe: a centre in decimal degrees and a radius in metres. */
export interface GeoNear {
  lat: number;
  lng: number;
  radius: number;
}

/**
 * The mailing address of an `address` field value: as the geocoding provider
 * matched it, or as it was written when the provider could not locate it.
 * Only `formatted` is always present.
 */
export interface GeoAddress {
  formatted: string;
  line1?: string;
  line2?: string;
  city?: string;
  region?: string;
  postal_code?: string;
  /** ISO 3166-1 alpha-2. */
  country?: string;
}

/**
 * An `address` field value as read. `lat` and `lng` are present together,
 * when the geocoding provider located the address, and absent otherwise
 * (only on a field that does not require a verified address). To write one,
 * send `{ address: "<text>" }` or `{ address: { line1, city, … } }` for the
 * server to look up during the save.
 */
export interface GeoPoint {
  lat?: number;
  lng?: number;
  address: GeoAddress;
}

/**
 * A flat `where:` map: field path → a bare value (shorthand for `$eq`) or a
 * condition object. Field paths for user fields are prefixed `data.`; intrinsic
 * properties (`slug`, `status`, …) are not. AND-combined by the server.
 */
export type Where = Record<string, unknown | WhereCondition>;

/** A filter tree for the `filters` argument — supports `$and`/`$or` to any depth. */
export interface FilterTree {
  where: Record<string, unknown>;
}

export type SortDirection = "asc" | "desc";

/** Sort spec: field path → direction. Applied left-to-right (insertion order). */
export type Sort = Record<string, SortDirection>;

/**
 * Hydration spec: reference field path → `"*"` (all fields) or an explicit list
 * of fields to expand.
 */
export type Hydrate = Record<string, "*" | string[]>;

/** Options shared by every read. */
export interface ReadOptions {
  /** Override the client's default locale for this call. */
  locale?: string;
  /** Override the client's site for this call. */
  siteKey?: string;
  /** Expand reference fields. */
  hydrate?: Hydrate;
  /** Return only these fields. Mutually exclusive with `exclude`. */
  include?: string[];
  /** Omit these fields. Mutually exclusive with `include`. */
  exclude?: string[];
}

/** Options for {@link PlenaryClient.listEntries}. */
export interface ListOptions extends ReadOptions {
  /** Flat AND filter. Mutually exclusive with `filters`. */
  where?: Where;
  /** Filter tree (for `$or`/`$and`). Mutually exclusive with `where`. */
  filters?: FilterTree;
  sort?: Sort;
  /** Max results (server default 100, max 500). */
  limit?: number;
  offset?: number;
  /** Ask for the total match count, surfaced as `total`. */
  count?: boolean;
}

/** Result of a list read. `total` is present only when `count: true` was set. */
export interface ListResult<TData = Record<string, unknown>> {
  items: Entry<TData>[];
  total?: number;
}

/** Field types a form model may contain (enforced by the server's allow-list). */
export type PublicFormFieldType =
  | "text"
  | "number"
  | "boolean"
  | "date"
  | "time"
  | "datetime"
  | "email"
  | "url"
  | "phone"
  | "color"
  | "state_province"
  | "country"
  | "postal_code"
  | "select"
  | "multi_select"
  | "tags"
  | "object"
  | "list"
  | "json";

/**
 * One field of a render-safe form definition. `settings`, `ui`, and `validation`
 * are omitted by the server when empty rather than shipped as `{}`.
 */
export interface PublicFormField {
  key: string;
  name: string;
  type: PublicFormFieldType;
  required: boolean;
  settings?: Record<string, unknown>;
  ui?: Record<string, unknown>;
  validation?: Record<string, unknown>;
}

/**
 * The render-safe form definition from `GET /api/v1/forms/{form_key}` — the one
 * model-shaped thing a public delivery key may read. Never includes ids,
 * timestamps, site assignments, private fields, or hidden fields.
 */
export interface PublicFormDefinition {
  key: string;
  name: string;
  description?: string;
  fields: PublicFormField[];
  /** Anti-spam time-trap token; when present, echo it back on submit as `ts`. */
  ts?: string;
}

/** Options for {@link PlenaryClient.submitForm}. */
export interface FormSubmitOptions {
  /** Override the client's site for this call. */
  siteKey?: string;
  /**
   * Honeypot value — the reserved `website` field a rendered form keeps hidden.
   * Send it verbatim (normally the empty string); a non-empty value marks the
   * entry as spam server-side.
   */
  website?: string;
  /** Time-trap token from {@link PublicFormDefinition.ts}, echoed back verbatim. */
  ts?: string;
}

/** Acknowledgement returned by {@link PlenaryClient.submitForm}. */
export interface FormSubmitResult {
  ok: boolean;
  id?: string;
}

/** One generated image variant. `url` is empty until the variant is ready. */
export interface MediaVariant {
  status: string;
  url?: string;
}

/**
 * A media item's detail, from `GET /api/v1/media/{media_id}`. URLs are
 * installation-relative paths (e.g. `/media/{id}/original.png`). Anything
 * that is not an image is delivered under its uploaded file name instead
 * (`/media/{id}/Q3%20Report.pdf`), so use `original_url` as given.
 */
export interface MediaDetail {
  media_id: string;
  media_type: string;
  mime_type: string;
  file_name: string;
  label: string;
  description: string;
  original_url: string;
  thumb_status?: string;
  thumb_url?: string;
  width?: number;
  height?: number;
  aspect_ratio?: number;
  variants?: Record<string, MediaVariant>;
}
