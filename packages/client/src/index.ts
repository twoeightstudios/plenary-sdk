/**
 * @plenary/client — the framework-free Plenary content client: published-read
 * content fetch, public form submission, and a typed query builder. Configured
 * with a public delivery API key; no admin endpoints.
 */

export { createClient, type PlenaryClient } from "./client.js";
export {
  buildReadParams,
  buildListParams,
  type QueryBase,
} from "./query.js";
export {
  PlenaryError,
  PlenaryNotFoundError,
  PlenaryValidationError,
  PlenaryForbiddenError,
  errorFromResponse,
} from "./errors.js";
export type {
  ClientConfig,
  Entry,
  Where,
  WhereCondition,
  FilterTree,
  Sort,
  SortDirection,
  Hydrate,
  ReadOptions,
  ListOptions,
  ListResult,
  FormSubmitResult,
  MediaVariant,
  MediaDetail,
} from "./types.js";
