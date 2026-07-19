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
