/**
 * Webhook consumer helpers: the payload types Plenary POSTs
 * and framework-neutral verification/parsing. Plenary does not sign requests
 * yet; verification is a shared-secret comparison against a header or query
 * parameter. When HMAC signing ships, it slots in here without changing the
 * call sites.
 */

/** The seven entry events a content-model webhook can subscribe to. The two
 * `entry.draft_*` events report a published entry's pending changes, which
 * only a site rendering drafts (an `include_drafts` key) can see. */
export type EntryWebhookEvent =
  | "entry.created"
  | "entry.updated"
  | "entry.published"
  | "entry.unpublished"
  | "entry.deleted"
  | "entry.draft_saved"
  | "entry.draft_discarded";

export const ENTRY_WEBHOOK_EVENTS: readonly EntryWebhookEvent[] = [
  "entry.created",
  "entry.updated",
  "entry.published",
  "entry.unpublished",
  "entry.deleted",
  "entry.draft_saved",
  "entry.draft_discarded",
];

/** The event carried by the console's Test button. The body is otherwise an
 * ordinary entry or form payload, built from the model's most recent entry. */
export const WEBHOOK_TEST_EVENT = "webhook.test";

/** Who caused the event. `label` survives the actor's deletion. */
export interface WebhookActor {
  type: "user" | "api_key" | "system";
  id?: string;
  label: string;
}

/** The entry's identity. Field selection never touches these. */
export interface WebhookEntryRef {
  id: string;
  site_key?: string;
  locale?: string;
  slug?: string;
  /** Directory path of the entry's folder ("/" at the model root). Does NOT
   * include the entry's own slug — join them to build a URL. */
  path?: string;
  status?: string;
  created_at?: string;
  updated_at?: string;
  published_at?: string;
}

/** A form entry's identity: no slug, locale, path, or publish state. */
export interface WebhookFormEntryRef {
  id: string;
  site_key?: string;
  status?: string;
  created_at?: string;
  source?: { ip?: string; user_agent?: string; referer?: string };
}

/** Payload for every `entry.*` event (and entry-shaped `webhook.test`). */
export interface EntryWebhookPayload<TData = Record<string, unknown>> {
  event: EntryWebhookEvent | typeof WEBHOOK_TEST_EVENT;
  delivery_id: string;
  occurred_at: string;
  webhook: { id: string; name?: string };
  model: { id: string; key?: string };
  entry: WebhookEntryRef;
  actor: WebhookActor;
  /** Paths that differ from the previous revision. Always present; empty for
   * `entry.created`, `entry.deleted` and `entry.draft_discarded`. */
  changed: string[];
  revision_id?: string;
  /** Field values per the webhook's field selection; absent for "no field data".
   * For `entry.draft_saved` these are the pending draft's values, not the live ones. */
  data?: TData;
}

/** Payload for `form.submitted` (and form-shaped `webhook.test`). */
export interface FormWebhookPayload<TData = Record<string, unknown>> {
  event: "form.submitted" | typeof WEBHOOK_TEST_EVENT;
  delivery_id: string;
  occurred_at: string;
  webhook: { id: string; name?: string };
  form: { id: string; key?: string };
  form_entry: WebhookFormEntryRef;
  data?: TData;
}

export type WebhookPayload = EntryWebhookPayload | FormWebhookPayload;

export function isEntryWebhookPayload(p: WebhookPayload): p is EntryWebhookPayload {
  return "entry" in p;
}

export function isFormWebhookPayload(p: WebhookPayload): p is FormWebhookPayload {
  return "form_entry" in p;
}

/** A request that is not a valid webhook delivery. `status` is the HTTP status
 * an endpoint should answer with — 4xx makes the delivery fail fast in the
 * console's delivery log instead of being retried for seven hours. */
export class PlenaryWebhookError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "PlenaryWebhookError";
    this.status = status;
  }
}

/** Constant-time comparison of a provided secret against the expected one.
 * An empty or missing `secret` never matches, so an unset environment
 * variable can't turn into "accept an empty header". */
export function verifyWebhookSecret(
  provided: string | null | undefined,
  secret: string,
): boolean {
  if (typeof provided !== "string" || !secret) return false;
  const enc = new TextEncoder();
  const a = enc.encode(provided);
  const b = enc.encode(secret);
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** Shape-checks a parsed JSON body and types it. Throws {@link PlenaryWebhookError}
 * (400) for anything that is not a Plenary webhook payload. */
export function parseWebhookPayload(body: unknown): WebhookPayload {
  const p = body as Record<string, unknown> | null;
  if (
    p === null ||
    typeof p !== "object" ||
    typeof p["event"] !== "string" ||
    typeof p["delivery_id"] !== "string" ||
    !("entry" in p || "form_entry" in p)
  ) {
    throw new PlenaryWebhookError(400, "Not a Plenary webhook payload");
  }
  return p as unknown as WebhookPayload;
}

/** Options for {@link parseWebhookRequest}. */
export interface ParseWebhookOptions {
  /** The shared secret configured on the webhook (as a secret header or query
   * parameter in the console). */
  secret: string;
  /** Header the secret arrives in. Default `x-plenary-secret`. */
  secretHeader?: string;
  /** Query parameter checked when the header is absent. Default `secret`. */
  secretQuery?: string;
}

/**
 * Verifies and parses a webhook delivery from a Fetch-API `Request`:
 * POST only, secret in the configured header or query parameter, JSON body of
 * one of the two payload shapes. Throws {@link PlenaryWebhookError} with the
 * status the endpoint should answer (405, 401, or 400).
 */
export async function parseWebhookRequest(
  request: Request,
  options: ParseWebhookOptions,
): Promise<WebhookPayload> {
  if (request.method !== "POST") {
    throw new PlenaryWebhookError(405, "Method not allowed");
  }
  if (!options.secret) {
    throw new PlenaryWebhookError(500, "Webhook secret is not configured");
  }
  const header = options.secretHeader ?? "x-plenary-secret";
  const query = options.secretQuery ?? "secret";
  const provided =
    request.headers.get(header) ?? new URL(request.url).searchParams.get(query);
  if (!verifyWebhookSecret(provided, options.secret)) {
    throw new PlenaryWebhookError(401, "Invalid webhook secret");
  }
  const body = await request.json().catch(() => {
    throw new PlenaryWebhookError(400, "Body is not valid JSON");
  });
  return parseWebhookPayload(body);
}

/**
 * Revalidation planning — which site URLs one entry webhook affects. Shared by
 * the framework adapters (`@plenary/next`, `@plenary/nuxt`), which own the
 * cache calls; this part is pure.
 */

/** Paths for one model: a fixed path, a list, or a function of the payload.
 * A function may return `null`/`undefined` to revalidate nothing. */
export type RevalidatePaths =
  | string
  | string[]
  | ((payload: EntryWebhookPayload) => string | string[] | null | undefined);

export interface RevalidateOptions extends ParseWebhookOptions {
  /**
   * Extra or overriding paths per model key. A mapped model replaces the
   * default URL entirely — include `entryUrl(payload)` (exported) in the
   * returned list to keep it.
   */
  paths?: Record<string, RevalidatePaths>;
  /** Builds the default URL for unmapped models. Defaults to joining the
   * entry's folder `path` and `slug`; return `null` to skip. */
  entryUrl?: (payload: EntryWebhookPayload) => string | null | undefined;
  /** Entry events that trigger revalidation. Default: every entry event the
   * webhook delivers — revalidation is idempotent and cheap, so over-firing
   * beats a stale page. */
  events?: EntryWebhookEvent[];
}

/** Default URL for an entry: folder path + slug (`/blog` + `spring-sale` →
 * `/blog/spring-sale`). A root-folder entry slugged `home` is the site's home
 * page, `/`. Entries without a slug (singletons) get no default. */
export function entryUrl(payload: EntryWebhookPayload): string | null {
  const { slug, path } = payload.entry;
  if (!slug) return null;
  const dir = path && path !== "/" ? path : "";
  if (!dir && slug === "home") return "/";
  return `${dir}/${slug}`;
}

export interface RevalidationPlan {
  /** Whether this payload is one the handler acts on. */
  relevant: boolean;
  /** True for the console's Test button — report, don't revalidate. */
  test: boolean;
  paths: string[];
}

/** Decides which paths one payload revalidates. Form payloads and entry
 * events outside `options.events` are not relevant. */
export function planRevalidation(
  payload: WebhookPayload,
  options: RevalidateOptions,
): RevalidationPlan {
  const none = { relevant: false, test: false, paths: [] };
  if (!isEntryWebhookPayload(payload)) return none;

  const test = payload.event === WEBHOOK_TEST_EVENT;
  if (!test && options.events && !options.events.includes(payload.event as EntryWebhookEvent)) {
    return none;
  }

  const modelKey = payload.model.key;
  const mapped = modelKey === undefined ? undefined : options.paths?.[modelKey];
  let paths: string | string[] | null | undefined;
  if (mapped === undefined) {
    paths = (options.entryUrl ?? entryUrl)(payload);
  } else {
    paths = typeof mapped === "function" ? mapped(payload) : mapped;
  }
  const pathList = paths == null ? [] : typeof paths === "string" ? [paths] : paths;

  return { relevant: true, test, paths: [...new Set(pathList)] };
}
