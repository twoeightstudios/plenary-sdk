import type {
  Where,
  WhereCondition,
  GeoNear,
  FilterTree,
  Sort,
  Hydrate,
  ReadOptions,
  ListOptions,
} from "./types.js";

/** The known `where:` operators; anything else on a condition object is passed through. */
const OPERATORS = new Set([
  "$eq",
  "$ne",
  "$lt",
  "$lte",
  "$gt",
  "$gte",
  "$in",
  "$nin",
  "$like",
  "$ilike",
  "$is_null",
  "$under",
  "$near",
]);

/** A value is a condition when it's a plain object whose keys are all operators. */
function isCondition(value: unknown): value is WhereCondition {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((k) => OPERATORS.has(k));
}

function encodeOperatorValue(op: string, value: unknown): string {
  if (op === "$in" || op === "$nin") {
    return Array.isArray(value) ? value.map(String).join(",") : String(value);
  }
  if (op === "$is_null") {
    return String(Boolean(value));
  }
  if (op === "$near") {
    const { lat, lng, radius } = value as GeoNear;
    return `${lat},${lng},${radius}`;
  }
  return String(value);
}

function appendWhere(params: URLSearchParams, where: Where): void {
  for (const [field, value] of Object.entries(where)) {
    if (isCondition(value)) {
      for (const [op, opValue] of Object.entries(value)) {
        params.append(`where:${field}.${op}`, encodeOperatorValue(op, opValue));
      }
    } else {
      // Bare value — the server assumes `$eq`.
      params.append(`where:${field}`, String(value));
    }
  }
}

function appendSort(params: URLSearchParams, sort: Sort): void {
  // Insertion order is the sort precedence (left-to-right).
  for (const [field, dir] of Object.entries(sort)) {
    params.append(`sort:${field}`, dir);
  }
}

function appendHydrate(params: URLSearchParams, hydrate: Hydrate): void {
  for (const [field, spec] of Object.entries(hydrate)) {
    params.append(`hydrate:${field}`, spec === "*" ? "*" : spec.join(","));
  }
}

/** Base context every request carries: which site and locale. */
export interface QueryBase {
  siteKey: string;
  locale: string;
}

function appendCommon(params: URLSearchParams, base: QueryBase, opts: ReadOptions): void {
  params.set("site_key", opts.siteKey ?? base.siteKey);
  params.set("locale", opts.locale ?? base.locale);

  if (opts.include && opts.exclude) {
    throw new Error("plenary: `include` and `exclude` are mutually exclusive");
  }
  if (opts.include?.length) params.set("include", opts.include.join(","));
  if (opts.exclude?.length) params.set("exclude", opts.exclude.join(","));
  if (opts.hydrate) appendHydrate(params, opts.hydrate);
}

/** Builds the query for a single-entry read (get / singleton). */
export function buildReadParams(base: QueryBase, opts: ReadOptions = {}): URLSearchParams {
  const params = new URLSearchParams();
  appendCommon(params, base, opts);
  return params;
}

/** Builds the query for a list read, including filters, sort, and pagination. */
export function buildListParams(base: QueryBase, opts: ListOptions = {}): URLSearchParams {
  const params = new URLSearchParams();
  appendCommon(params, base, opts);

  if (opts.where && opts.filters) {
    throw new Error("plenary: `where` and `filters` are mutually exclusive");
  }
  if (opts.filters) {
    params.set("filters", JSON.stringify(opts.filters satisfies FilterTree));
  } else if (opts.where) {
    appendWhere(params, opts.where);
  }

  if (opts.sort) appendSort(params, opts.sort);
  if (opts.limit !== undefined) params.set("limit", String(opts.limit));
  if (opts.offset !== undefined) params.set("offset", String(opts.offset));
  if (opts.count) params.set("count", "true");

  return params;
}
