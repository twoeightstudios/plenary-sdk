import { readFileSync } from "node:fs";
import { Command, CommanderError } from "commander";
import type { Io } from "./config.js";
import { describeError, exitCodeFor } from "./output.js";
import { registerAdmin } from "./commands/admin.js";
import { registerApi } from "./commands/api.js";
import { registerAuth } from "./commands/auth.js";
import { registerCatalog } from "./commands/catalog.js";
import { registerEntries } from "./commands/entries.js";
import { registerContentFolders } from "./commands/folders.js";
import { registerFormEntries } from "./commands/formentries.js";
import { registerGraphQL } from "./commands/graphql.js";
import { registerMedia } from "./commands/media.js";
import { registerMetadata } from "./commands/metadata.js";
import { registerInit } from "./commands/init.js";
import { registerStatus } from "./commands/status.js";

function version(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    return pkg.version;
  } catch {
    return "0.0.0";
  }
}

export function createProgram(io: Io): Command {
  const program = new Command("plenary")
    .description("Command-line client for the Plenary API")
    .version(version(), "-v, --version")
    .option("--base-url <url>", "instance URL (PLENARY_BASE_URL)")
    .option("--api-key <key>", "API key (PLENARY_CLI_API_KEY)")
    .option("--site <key>", "site key (PLENARY_SITE_KEY)")
    .option("--locale <code>", "locale (PLENARY_LOCALE)")
    .option("--config <path>", "plenary.json to use (default: nearest, searching upward)")
    .option("--json", "print machine-readable JSON")
    .option("--debug", "print requests and stack traces to stderr")
    .showHelpAfterError("(run with --help for usage)")
    .exitOverride()
    .configureOutput({
      writeOut: (s) => io.stdout.write(s),
      writeErr: (s) => io.stderr.write(s),
    });

  registerInit(program, io);
  registerAuth(program, io);
  registerStatus(program, io);
  registerMetadata(program, io);
  registerCatalog(program, io, "models");
  registerFormEntries(registerCatalog(program, io, "forms"), io);
  registerEntries(program, io);
  registerContentFolders(program, io);
  registerMedia(program, io);
  registerAdmin(program, io);
  registerGraphQL(program, io);
  registerApi(program, io);
  return program;
}

/** Runs one invocation and returns the exit code; never throws. */
export async function run(argv: string[], io: Io): Promise<number> {
  const program = createProgram(io);
  try {
    await program.parseAsync(argv, { from: "user" });
    return 0;
  } catch (err) {
    if (err instanceof CommanderError) {
      // Commander has already written help or its own message.
      return exitCodeFor(err);
    }
    const debug = Boolean(program.opts<{ debug?: boolean }>().debug);
    const message = describeError(err, debug);
    if (message !== "plenary: ") io.stderr.write(message + "\n");
    return exitCodeFor(err);
  }
}
