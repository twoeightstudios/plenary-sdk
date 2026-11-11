/** The server's error envelope: `{ error: { code, vars? } }`. */
interface ServerErrorBody {
  error?: { code?: string; vars?: Record<string, unknown> };
}

/** Base error for a non-2xx response from the CMS. */
export class PlenaryError extends Error {
  readonly status: number;
  /** The server's i18n error code (e.g. `entry_query_limit_exceeded`), if any. */
  readonly code: string;
  /** Interpolation variables the server attached to the code. */
  readonly vars?: Record<string, unknown>;

  constructor(status: number, code: string, vars?: Record<string, unknown>) {
    super(`Plenary request failed (${status}): ${code}`);
    this.name = "PlenaryError";
    this.status = status;
    this.code = code;
    this.vars = vars;
  }
}

/** A 404 — model or entry not found (or hidden by a private model). */
export class PlenaryNotFoundError extends PlenaryError {
  constructor(code: string, vars?: Record<string, unknown>) {
    super(404, code, vars);
    this.name = "PlenaryNotFoundError";
  }
}

/** A 400/422 — malformed query or invalid input. */
export class PlenaryValidationError extends PlenaryError {
  constructor(status: number, code: string, vars?: Record<string, unknown>) {
    super(status, code, vars);
    this.name = "PlenaryValidationError";
  }
}

/** A 403 — the key may not read the requested site/resource. */
export class PlenaryForbiddenError extends PlenaryError {
  constructor(code: string, vars?: Record<string, unknown>) {
    super(403, code, vars);
    this.name = "PlenaryForbiddenError";
  }
}

/** One error from a GraphQL response's `errors` array. */
export interface GraphQLErrorItem {
  message: string;
  path?: (string | number)[];
  locations?: { line: number; column: number }[];
  /** `code` is the server's error code; the REST `vars` sit beside it. */
  extensions?: { code?: string } & Record<string, unknown>;
}

/**
 * A GraphQL response that carried `errors`. `status` is the HTTP status: 400
 * when the document was refused before it ran, 200 when a root field failed
 * beside others that resolved, in which case `data` holds the rest.
 */
export class PlenaryGraphQLError extends PlenaryError {
  readonly errors: GraphQLErrorItem[];
  readonly data: unknown;

  constructor(status: number, errors: GraphQLErrorItem[], data: unknown) {
    const { code = "graphql_execution_failed", ...vars } = errors[0]?.extensions ?? {};
    super(status, code, Object.keys(vars).length ? vars : undefined);
    this.name = "PlenaryGraphQLError";
    this.errors = errors;
    this.data = data;
  }
}

/** Builds the right error subclass from a failed response's status and body. */
export function errorFromResponse(status: number, body: unknown): PlenaryError {
  const parsed = body as ServerErrorBody | null;
  const code = parsed?.error?.code ?? `http_${status}`;
  const vars = parsed?.error?.vars;
  switch (status) {
    case 404:
      return new PlenaryNotFoundError(code, vars);
    case 403:
      return new PlenaryForbiddenError(code, vars);
    case 400:
    case 422:
      return new PlenaryValidationError(status, code, vars);
    default:
      return new PlenaryError(status, code, vars);
  }
}
