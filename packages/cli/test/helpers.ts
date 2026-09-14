import { PassThrough, Writable } from "node:stream";
import type { Io } from "../src/config.js";

export interface Capture {
  url: string;
  init: RequestInit;
}

/** A fetch stub that records calls and answers each with the next canned response. */
export function stubFetch(
  responses: Array<{ status: number; body?: unknown; headers?: Record<string, string>; text?: string }>,
): { fetch: typeof globalThis.fetch; calls: Capture[] } {
  const calls: Capture[] = [];
  const queue = [...responses];
  const impl = (async (input: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    const next = queue.shift() ?? { status: 200, body: null };
    const text = next.text ?? (next.body === undefined || next.body === null ? "" : JSON.stringify(next.body));
    const headers = next.text !== undefined ? { ...next.headers } : { "Content-Type": "application/json", ...next.headers };
    return new Response(text === "" ? null : text, { status: next.status, headers });
  }) as unknown as typeof globalThis.fetch;
  return { fetch: impl, calls };
}

export interface TestIo extends Io {
  out: () => string;
  err: () => string;
}

/** An Io whose streams are captured, with no environment and no terminal. */
export function testIo(over: Partial<Io> & { stdinText?: string } = {}): TestIo {
  let out = "";
  let err = "";
  const stdout = new Writable({
    write(chunk, _enc, cb) {
      out += String(chunk);
      cb();
    },
  });
  const stderr = new Writable({
    write(chunk, _enc, cb) {
      err += String(chunk);
      cb();
    },
  });
  const stdin = new PassThrough();
  if (over.stdinText !== undefined) stdin.end(over.stdinText);
  const { stdinText: _ignored, ...rest } = over;
  return {
    stdout,
    stderr,
    stdin,
    env: {},
    cwd: "/nonexistent",
    fetch: stubFetch([]).fetch,
    isTTY: false,
    ...rest,
    out: () => out,
    err: () => err,
  };
}
