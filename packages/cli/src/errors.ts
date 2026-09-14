/**
 * An error the CLI raised itself (as opposed to one the server returned).
 * exitCode 2 is a usage problem — a missing credential, a malformed flag —
 * and 1 is everything else.
 */
export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}

export function usageError(message: string): CliError {
  return new CliError(message, 2);
}
