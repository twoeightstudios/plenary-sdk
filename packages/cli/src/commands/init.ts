import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import type { Command } from "commander";
import {
  CONFIG_FILE,
  DEFAULT_METADATA_DIR,
  resolveContext,
  type GlobalOptions,
  type Io,
  type ProjectConfig,
} from "../config.js";
import { usageError } from "../errors.js";

export function registerInit(program: Command, io: Io): void {
  program
    .command("init")
    .description(`Write a ${CONFIG_FILE} for this project (never a credential)`)
    .option("--dir <path>", "metadata directory, relative to the config file", DEFAULT_METADATA_DIR)
    .option("-f, --force", `overwrite an existing ${CONFIG_FILE}`)
    .addHelpText(
      "after",
      `
The base URL, site and locale come from --base-url, --site and --locale (or
their PLENARY_* variables); anything missing is prompted for on a terminal.`,
    )
    .action(async (opts: { dir: string; force?: boolean }, cmd: Command) => {
      const target = path.join(io.cwd, CONFIG_FILE);
      if (existsSync(target) && !opts.force) {
        throw usageError(`${target} already exists (pass --force to overwrite)`);
      }
      const globals = cmd.optsWithGlobals<GlobalOptions>();
      // Read what the environment already says, but not a parent's plenary.json:
      // init describes this directory, not one above it.
      const ctx = resolveContext({ ...globals, config: undefined }, { ...io, cwd: path.parse(io.cwd).root });

      const baseUrl = globals.baseUrl ?? ctx.baseUrl ?? (await ask(io, "Base URL (https://cms.example.com)"));
      if (!baseUrl) throw usageError("a base URL is required: pass --base-url or set PLENARY_BASE_URL");
      const siteKey = globals.site ?? ctx.siteKey ?? (await ask(io, "Site key", "default"));
      const locale = globals.locale ?? ctx.locale ?? (await ask(io, "Locale", "en-us"));

      const config: ProjectConfig = { baseUrl: baseUrl.replace(/\/+$/, "") };
      if (siteKey) config.siteKey = siteKey;
      if (locale) config.locale = locale;
      if (opts.dir !== DEFAULT_METADATA_DIR) config.metadataDir = opts.dir;

      writeFileSync(target, JSON.stringify(config, null, 2) + "\n");
      io.stdout.write(`wrote ${target}\n`);
    });
}

/** Prompts on a terminal; returns the default (or undefined) without one. */
async function ask(io: Io, label: string, fallback?: string): Promise<string | undefined> {
  if (!io.isTTY) return fallback;
  const rl = createInterface({ input: io.stdin, output: io.stderr });
  try {
    const answer = (await rl.question(fallback ? `${label} [${fallback}]: ` : `${label}: `)).trim();
    return answer === "" ? fallback : answer;
  } finally {
    rl.close();
  }
}
