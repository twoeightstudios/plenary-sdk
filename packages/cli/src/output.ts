import { PlenaryError } from "@plenary/client";
import { CommanderError } from "commander";
import { CliError } from "./errors.js";

/** Renders rows as aligned columns; the first row is the header when `header` is set. */
export function formatTable(rows: string[][], header?: string[]): string {
  const all = header ? [header, ...rows] : rows;
  if (all.length === 0) return "";
  const widths: number[] = [];
  for (const row of all) {
    row.forEach((cell, i) => {
      widths[i] = Math.max(widths[i] ?? 0, cell.length);
    });
  }
  return all
    .map((row) =>
      row
        .map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i] ?? 0)))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

export function toJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** One line for stderr describing why a command failed. */
export function describeError(err: unknown, debug = false): string {
  if (err instanceof PlenaryError) {
    let line = `plenary: ${err.code} (HTTP ${err.status})`;
    if (err.vars && Object.keys(err.vars).length > 0) {
      line += "\n" + Object.entries(err.vars).map(([k, v]) => `  ${k}: ${fmtVar(v)}`).join("\n");
    }
    return line;
  }
  if (err instanceof CliError) return `plenary: ${err.message}`;
  if (err instanceof Error) {
    const cause = err.cause instanceof Error ? `: ${err.cause.message}` : "";
    return debug && err.stack ? err.stack : `plenary: ${err.message}${cause}`;
  }
  return `plenary: ${String(err)}`;
}

export function exitCodeFor(err: unknown): number {
  if (err instanceof CliError) return err.exitCode;
  if (err instanceof CommanderError) return err.exitCode === 0 ? 0 : 2;
  return 1;
}

function fmtVar(v: unknown): string {
  return typeof v === "string" ? v : JSON.stringify(v);
}
