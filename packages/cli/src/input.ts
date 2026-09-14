import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import type { Io } from "./config.js";
import { usageError } from "./errors.js";

/** `k=v` pairs → object; a repeated key keeps the last value. */
export function parsePairs(pairs: string[], sep: string, what: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of pairs) {
    const i = pair.indexOf(sep);
    if (i <= 0) throw usageError(`invalid ${what} "${pair}": expected key${sep}value`);
    out[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  }
  return out;
}

/** Inline text, `@file`, or `-` for stdin. */
export async function readText(data: string, stdin: NodeJS.ReadableStream): Promise<string> {
  if (data === "-") return readStream(stdin);
  if (data.startsWith("@")) {
    try {
      return readFileSync(data.slice(1), "utf8");
    } catch (err) {
      throw usageError(`cannot read ${data.slice(1)}: ${(err as Error).message}`);
    }
  }
  return data;
}

/** Inline JSON, `@file`, or `-` for stdin; returns the parsed value. */
export async function readData(data: string, stdin: NodeJS.ReadableStream, flag = "--data"): Promise<unknown> {
  const text = await readText(data, stdin);
  try {
    return JSON.parse(text);
  } catch (err) {
    throw usageError(`${flag} is not valid JSON: ${(err as Error).message}`);
  }
}

/** Like readData, but insists on a JSON object. */
export async function readObject(
  data: string,
  stdin: NodeJS.ReadableStream,
  flag = "--data",
): Promise<Record<string, unknown>> {
  const value = await readData(data, stdin, flag);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw usageError(`${flag} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

export async function readStream(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer | string));
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Asks before something destructive. `yes` (from -y) skips the question; a
 * run with no terminal and no -y is refused rather than silently answered.
 */
export async function confirm(io: Io, question: string, yes: boolean): Promise<void> {
  if (yes) return;
  if (!io.isTTY) throw usageError(`${question} — pass -y to confirm without a terminal`);
  const rl = createInterface({ input: io.stdin, output: io.stderr });
  try {
    const answer = (await rl.question(`${question} [y/N] `)).trim().toLowerCase();
    if (answer !== "y" && answer !== "yes") throw usageError("aborted");
  } finally {
    rl.close();
  }
}

/** Prompts for one line on a terminal; without one, reads a line from stdin. */
export async function readLine(io: Io, prompt: string): Promise<string> {
  const rl = createInterface({ input: io.stdin, output: io.isTTY ? io.stderr : undefined, terminal: io.isTTY });
  try {
    if (!io.isTTY) {
      const it = rl[Symbol.asyncIterator]();
      const { value } = await it.next();
      return (value ?? "").trim();
    }
    return (await rl.question(prompt)).trim();
  } finally {
    rl.close();
  }
}

/**
 * Prompts for a secret without echoing it. On a terminal the input is put in
 * raw mode and read a key at a time; otherwise a line is read from stdin, so
 * a script can pipe a password in.
 */
export async function readSecret(io: Io, prompt: string): Promise<string> {
  const stdin = io.stdin as NodeJS.ReadableStream & { setRawMode?: (raw: boolean) => void };
  if (!io.isTTY || typeof stdin.setRawMode !== "function") return readLine(io, prompt);
  io.stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  try {
    return await new Promise<string>((resolve, reject) => {
      let value = "";
      const onData = (chunk: Buffer | string) => {
        for (const ch of String(chunk)) {
          const code = ch.charCodeAt(0);
          if (code === 3) {
            cleanup();
            reject(usageError("aborted"));
            return;
          }
          if (code === 13 || code === 10) {
            cleanup();
            io.stderr.write("\n");
            resolve(value);
            return;
          }
          if (code === 127 || code === 8) value = value.slice(0, -1);
          else value += ch;
        }
      };
      const cleanup = () => {
        stdin.off("data", onData);
        stdin.setRawMode?.(false);
        stdin.pause();
      };
      stdin.on("data", onData);
    });
  } finally {
    stdin.setRawMode?.(false);
  }
}
