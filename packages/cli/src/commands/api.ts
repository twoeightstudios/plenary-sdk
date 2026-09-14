import type { Command } from "commander";
import { resolveContext, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { CliError, usageError } from "../errors.js";
import { parsePairs, readData } from "../input.js";
import { describeError, toJson } from "../output.js";
import { errorFromResponse } from "@plenary/client";

const METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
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
