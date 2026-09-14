import type { ListOptions, ReadOptions, Sort, Where } from "@plenary/client";
import { usageError } from "../errors.js";
import { readData } from "../input.js";

/** The flags shared by every listing command. */
export interface ListFlags {
  where?: string[];
  filters?: string;
  sort?: string[];
  limit?: string;
  offset?: string;
  include?: string;
  exclude?: string;
  hydrate?: string[];
  count?: boolean;
}

const OPERATORS = new Set(["$eq", "$ne", "$lt", "$lte", "$gt", "$gte", "$in", "$nin", "$like", "$ilike", "$is_null"]);

/**
 * `field=value` is equality; `field=$op:value` is one of the Content API's
 * operators, with `$in`/`$nin` taking a comma list and `$is_null` a boolean.
 */
export function parseWhere(specs: string[]): Where {
  const where: Where = {};
  for (const spec of specs) {
    const eq = spec.indexOf("=");
    if (eq <= 0) throw usageError(`invalid --where "${spec}": expected field=value or field=$op:value`);
    const field = spec.slice(0, eq).trim();
    const raw = spec.slice(eq + 1);
    if (!raw.startsWith("$")) {
      where[field] = raw;
      continue;
    }
    const colon = raw.indexOf(":");
    const op = colon === -1 ? raw : raw.slice(0, colon);
    const value = colon === -1 ? "" : raw.slice(colon + 1);
    if (!OPERATORS.has(op)) throw usageError(`invalid --where "${spec}": unknown operator ${op}`);
    let typed: unknown = value;
    if (op === "$in" || op === "$nin") typed = value.split(",").map((s) => s.trim()).filter(Boolean);
    else if (op === "$is_null") typed = value === "" || value === "true";
    const existing = (where[field] ?? {}) as Record<string, unknown>;
    where[field] = { ...(typeof existing === "object" ? existing : {}), [op]: typed };
  }
  return where;
}

/** `field` or `field:desc`, in precedence order. */
export function parseSort(specs: string[]): Sort {
  const sort: Sort = {};
  for (const spec of specs) {
    const [field, dir = "asc"] = spec.split(":");
    if (!field || (dir !== "asc" && dir !== "desc")) {
      throw usageError(`invalid --sort "${spec}": expected field or field:asc|desc`);
    }
    sort[field] = dir;
  }
  return sort;
}

function parseHydrate(specs: string[]): ReadOptions["hydrate"] {
  const out: Record<string, "*" | string[]> = {};
  for (const spec of specs) {
    const [field, list] = spec.split("=");
    if (!field) throw usageError(`invalid --hydrate "${spec}"`);
    out[field] = list === undefined || list === "*" ? "*" : list.split(",");
  }
  return out;
}

function parseInt10(value: string | undefined, flag: string): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw usageError(`${flag} must be a non-negative integer`);
  return n;
}

export async function toReadOptions(flags: ListFlags): Promise<ReadOptions> {
  const opts: ReadOptions = {};
  if (flags.include) opts.include = flags.include.split(",");
  if (flags.exclude) opts.exclude = flags.exclude.split(",");
  if (flags.hydrate?.length) opts.hydrate = parseHydrate(flags.hydrate);
  return opts;
}

export async function toListOptions(flags: ListFlags, stdin: NodeJS.ReadableStream): Promise<ListOptions> {
  const opts: ListOptions = await toReadOptions(flags);
  if (flags.where?.length && flags.filters) throw usageError("--where and --filters are mutually exclusive");
  if (flags.where?.length) opts.where = parseWhere(flags.where);
  if (flags.filters) opts.filters = (await readData(flags.filters, stdin, "--filters")) as ListOptions["filters"];
  if (flags.sort?.length) opts.sort = parseSort(flags.sort);
  const limit = parseInt10(flags.limit, "--limit");
  const offset = parseInt10(flags.offset, "--offset");
  if (limit !== undefined) opts.limit = limit;
  if (offset !== undefined) opts.offset = offset;
  if (flags.count) opts.count = true;
  return opts;
}
