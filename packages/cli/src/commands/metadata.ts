import path from "node:path";
import type { Command } from "commander";
import { resolveContext, type Context, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { usageError } from "../errors.js";
import { toJson } from "../output.js";
import { readTree, writeTree, type YamlFile } from "../metadata/dir.js";
import { formatPlan, type ImportResult } from "../metadata/plan.js";

interface DirOption {
  dir?: string;
  verbose?: boolean;
  dryRun?: boolean;
}

/** `--dir` is relative to the cwd; the configured directory to the config file. */
function treeRoot(ctx: Context, opts: DirOption): string {
  return opts.dir ? path.resolve(ctx.io.cwd, opts.dir) : path.resolve(ctx.projectRoot, ctx.metadataDir);
}

function readTreeOrFail(root: string): YamlFile[] {
  const files = readTree(root);
  if (files.length === 0) throw usageError(`no YAML files under ${root}/models or ${root}/forms`);
  return files;
}

async function runImport(ctx: Context, root: string, apply: boolean, verbose: boolean): Promise<void> {
  const files = readTreeOrFail(root);
  const res = await request<ImportResult>(ctx, "POST", "metadata/models/import", { body: { files, apply } });
  if (ctx.json) ctx.io.stdout.write(toJson(res.data) + "\n");
  else ctx.io.stdout.write(formatPlan(res.data, verbose) + "\n");
}

export function registerMetadata(program: Command, io: Io): void {
  const metadata = program
    .command("metadata")
    .description("Keep a directory of model and form YAML in step with the instance")
    .addHelpText(
      "after",
      `
The tree is models/<key>.yaml and forms/<key>.yaml under the metadata
directory ("metadataDir" in plenary.json, default ./plenary). See
docs/CONTENT_MODELS.md, "YAML import and export".`,
    );

  metadata
    .command("pull")
    .description("Write every model and form the key may read into the directory")
    .option("--dir <path>", "metadata directory (default: the configured one)")
    .action(async (opts: DirOption, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const root = treeRoot(ctx, opts);
      const res = await request<{ files: YamlFile[] }>(ctx, "GET", "metadata/models");
      const result = writeTree(root, res.data.files);
      if (ctx.json) {
        io.stdout.write(toJson({ dir: root, ...result }) + "\n");
        return;
      }
      io.stdout.write(`wrote ${result.written.length} file${result.written.length === 1 ? "" : "s"} to ${root}\n`);
      if (result.written.length === 0) {
        // The server answers a key that may read no models with an empty tree,
        // not a refusal, so say what the likely cause is.
        io.stderr.write("the server sent no models: the key may lack content:models:read (a public key never has it)\n");
      }
      if (result.stale.length) {
        io.stdout.write(`not on the server (left in place):\n${result.stale.map((p) => `  ${p}`).join("\n")}\n`);
      }
    });

  metadata
    .command("diff")
    .description("Preview what push would change, without writing anything")
    .option("--dir <path>", "metadata directory (default: the configured one)")
    .option("--verbose", "list unchanged models too")
    .action(async (opts: DirOption, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      await runImport(ctx, treeRoot(ctx, opts), false, Boolean(opts.verbose));
    });

  metadata
    .command("push")
    .description("Apply the directory to the instance (creates and updates; never deletes)")
    .option("--dir <path>", "metadata directory (default: the configured one)")
    .option("--dry-run", "same as diff")
    .option("--verbose", "list unchanged models too")
    .action(async (opts: DirOption, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      await runImport(ctx, treeRoot(ctx, opts), !opts.dryRun, Boolean(opts.verbose));
    });
}
