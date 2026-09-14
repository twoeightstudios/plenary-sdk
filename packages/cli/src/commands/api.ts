import { readFileSync } from "node:fs";
import type { Command } from "commander";
import { resolveContext, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { CliError, usageError } from "../errors.js";
import { describeError, toJson } from "../output.js";
import { errorFromResponse } from "@plenary/client";

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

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

/** Inline JSON, `@file`, or `-` for stdin; returns the parsed value. */
export async function readData(data: string, stdin: NodeJS.ReadableStream): Promise<unknown> {
  let text: string;
  if (data === "-") {
    text = await readStream(stdin);
  } else if (data.startsWith("@")) {
    try {
      text = readFileSync(data.slice(1), "utf8");
    } catch (err) {
      throw usageError(`cannot read ${data.slice(1)}: ${(err as Error).message}`);
    }
  } else {
    text = data;
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw usageError(`--data is not valid JSON: ${(err as Error).message}`);
  }
}

async function readStream(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer | string));
  return Buffer.concat(chunks).toString("utf8");
}

export function registerApi(program: Command, io: Io): void {
  program
    .command("api")
    .description("Call any API endpoint and print the response body")
    .argument("<method>", "GET, POST, PUT, PATCH, DELETE, or HEAD")
    .argument("<path>", "a path such as models or /api/v1/models")
    .option("-d, --data <json>", "request body: inline JSON, @file, or - for stdin")
    .option("-q, --query <key=value>", "query parameter (repeatable)", collect, [])
    .option("-H, --header <key:value>", "request header (repeatable)", collect, [])
    .option("-i, --include", "print the status line and response headers to stderr")
    .addHelpText(
      "after",
      `
Examples:
  plenary api GET models
  plenary api GET content/post -q site_key=main -q limit=5
  plenary api POST content/post -q site_key=main -d '{"fields":{"title":"Hello"}}'
  plenary api PUT models/<uuid> -d @model.json`,
    )
    .action(
      async (
        methodArg: string,
        path: string,
        opts: { data?: string; query: string[]; header: string[]; include?: boolean },
        cmd: Command,
      ) => {
        const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
        const method = methodArg.toUpperCase();
        if (!METHODS.has(method)) throw usageError(`unsupported method "${methodArg}"`);

        const body = opts.data !== undefined ? await readData(opts.data, io.stdin) : undefined;
        const res = await request(ctx, method, path, {
          query: parsePairs(opts.query, "=", "query parameter"),
          headers: parsePairs(opts.header, ":", "header"),
          body,
          auth: "optional",
          allowError: true,
        });

        if (opts.include) {
          io.stderr.write(`HTTP ${res.status}\n`);
          res.headers.forEach((v: string, k: string) => io.stderr.write(`${k}: ${v}\n`));
          io.stderr.write("\n");
        }
        if (res.data !== null) {
          io.stdout.write((typeof res.data === "string" ? res.data : toJson(res.data)) + "\n");
        }
        if (!res.ok) {
          io.stderr.write(describeError(errorFromResponse(res.status, res.data)) + "\n");
          throw new CliError("", 1);
        }
      },
    );
}
