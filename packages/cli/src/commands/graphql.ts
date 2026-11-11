import type { Command } from "commander";
import { PlenaryGraphQLError } from "@plenary/client";
import { resolveContext, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { contentClient, requireSiteKey } from "../entries/client.js";
import { CliError } from "../errors.js";
import { parsePairs, readObject, readText } from "../input.js";
import { describeError, toJson } from "../output.js";

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

/** A `--var` value: JSON when it parses, else the text as a string. */
function parseVar(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export function registerGraphQL(program: Command, io: Io): void {
  const graphql = program
    .command("graphql")
    .description("Run a GraphQL query against the site and print the response")
    .argument("<query>", "the document: inline text, @file, or - for stdin")
    .option("-V, --var <name=value>", "a variable; the value is JSON when it parses, else a string (repeatable)", collect, [])
    .option("--variables <json>", "all variables as one JSON object: inline, @file, or - for stdin")
    .option("--operation <name>", "the operation to run when the document holds several")
    .addHelpText(
      "after",
      `
Examples:
  plenary graphql '{ post(limit: 3) { items { slug title } total } }'
  plenary graphql @posts.graphql --var limit=3 --var 'where={"status":{"eq":"published"}}'
  plenary graphql schema > schema.graphql`,
    )
    .action(
      async (
        queryArg: string,
        opts: { var: string[]; variables?: string; operation?: string },
        cmd: Command,
      ) => {
        const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
        const query = await readText(queryArg, io.stdin);
        const variables: Record<string, unknown> =
          opts.variables !== undefined ? await readObject(opts.variables, io.stdin, "--variables") : {};
        for (const [k, v] of Object.entries(parsePairs(opts.var, "=", "variable"))) variables[k] = parseVar(v);

        const client = await contentClient(ctx);
        try {
          const data = await client.graphql(query, variables, { operationName: opts.operation });
          io.stdout.write(toJson({ data }) + "\n");
        } catch (err) {
          if (!(err instanceof PlenaryGraphQLError)) throw err;
          io.stdout.write(toJson({ data: err.data, errors: err.errors }) + "\n");
          io.stderr.write(describeError(err) + "\n");
          throw new CliError("", 1);
        }
      },
    );

  graphql
    .command("schema")
    .description("Print the site's GraphQL schema as SDL, in the credential's variant")
    .action(async (_opts: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const res = await request<string>(ctx, "GET", "graphql/schema", { query: { site_key: requireSiteKey(ctx) } });
      io.stdout.write(res.data.endsWith("\n") ? res.data : res.data + "\n");
    });
}
