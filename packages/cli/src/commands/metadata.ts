import path from "node:path";
import type { Command } from "commander";
import { resolveContext, type Context, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { usageError } from "../errors.js";
import { confirm } from "../input.js";
import { toJson } from "../output.js";
import { filterKinds, parseKinds, readTree, writeTree, type Kind, type YamlFile } from "../metadata/dir.js";
import { formatPlan, type ImportResult } from "../metadata/plan.js";

interface DirOption {
  dir?: string;
  only?: string;
  verbose?: boolean;
  dryRun?: boolean;
  prune?: boolean;
  yes?: boolean;
}

function kindsOf(opts: DirOption): Kind[] {
  try {
    return parseKinds(opts.only);
  } catch (err) {
    throw usageError(`--only: ${(err as Error).message}`);
  }
}

/** `--dir` is relative to the cwd; the configured directory to the config file. */
function treeRoot(ctx: Context, opts: DirOption): string {
  return opts.dir ? path.resolve(ctx.io.cwd, opts.dir) : path.resolve(ctx.projectRoot, ctx.metadataDir);
}

function readTreeOrFail(root: string, kinds: Kind[]): YamlFile[] {
  const files = filterKinds(readTree(root), kinds);
  if (files.length === 0) throw usageError(`no YAML files under ${root}/{${kinds.join(",")}}`);
  return files;
}

/**
 * Both diff and push: the plan is always previewed first, and a push with
 * --prune is confirmed against that preview before anything is deleted.
 */
async function runImport(ctx: Context, root: string, opts: DirOption, apply: boolean): Promise<void> {
  const kinds = kindsOf(opts);
  const files = readTreeOrFail(root, kinds);
  const prune = Boolean(opts.prune);
  const body = { files, apply: false, prune };
  let res = await request<ImportResult>(ctx, "POST", "metadata/import", { body });
  const deletes = res.data.changes.filter((c) => c.action === "delete");

  if (apply) {
    if (deletes.length > 0) {
      if (!ctx.json) ctx.io.stdout.write(formatPlan(res.data, Boolean(opts.verbose)) + "\n");
      await confirm(ctx.io, `Delete ${deletes.length} ${deletes.length === 1 ? "entity" : "entities"} from the instance?`, Boolean(opts.yes));
    }
    res = await request<ImportResult>(ctx, "POST", "metadata/import", { body: { ...body, apply: true } });
  }
  if (ctx.json) ctx.io.stdout.write(toJson(res.data) + "\n");
  else ctx.io.stdout.write(formatPlan(res.data, Boolean(opts.verbose)) + "\n");
}

const onlyOption = ["--only <kinds>", "comma list of models, forms, roles, sites (default: all)"] as const;

export function registerMetadata(program: Command, io: Io): void {
  const metadata = program
    .command("metadata")
    .description("Keep a directory of model and form YAML in step with the instance")
    .addHelpText(
      "after",
      `
The tree is models/, forms/, roles/ and sites/ under the metadata directory
("metadataDir" in plenary.json, default ./plenary), one <key>.yaml per
entity. Models and forms need an API key or a session; roles and sites need
a user session (plenary login). See docs/CLI.md.`,
    );

  metadata
    .command("pull")
    .description("Write every model, form, role and site the credential may read into the directory")
    .option("--dir <path>", "metadata directory (default: the configured one)")
    .option(...onlyOption)
    .action(async (opts: DirOption, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const root = treeRoot(ctx, opts);
      const kinds = kindsOf(opts);
      const res = await request<{ files: YamlFile[]; omitted?: string[] }>(ctx, "GET", "metadata", {
        query: { only: kinds.join(",") },
      });
      const result = writeTree(root, res.data.files, kinds);
      const omitted = res.data.omitted ?? [];
      if (ctx.json) {
        io.stdout.write(toJson({ dir: root, ...result, omitted }) + "\n");
        return;
      }
      io.stdout.write(`wrote ${result.written.length} file${result.written.length === 1 ? "" : "s"} to ${root}\n`);
      if (omitted.length) {
        io.stderr.write(`not included, the credential may not read them: ${omitted.join(", ")}\n`);
      }
      if (result.written.length === 0 && omitted.length === 0) {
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
    .option(...onlyOption)
    .option("--prune", "include what push --prune would delete")
    .option("--verbose", "list unchanged entities too")
    .action(async (opts: DirOption, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      await runImport(ctx, treeRoot(ctx, opts), opts, false);
    });

  metadata
    .command("push")
    .description("Apply the directory to the instance (creates and updates; deletes only with --prune)")
    .option("--dir <path>", "metadata directory (default: the configured one)")
    .option(...onlyOption)
    .option("--prune", "also delete entities absent from the directory, within the kinds it holds")
    .option("-y, --yes", "do not ask before pruning")
    .option("--dry-run", "same as diff")
    .option("--verbose", "list unchanged entities too")
    .addHelpText(
      "after",
      `
--prune deletes only within the kinds present in the directory: a tree with
no roles/ cannot delete a role. System-owned roles are never touched and are
reported as skipped. The plan is shown and confirmed before anything is
deleted; -y skips the question, and a run with no terminal needs it.`,
    )
    .action(async (opts: DirOption, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      await runImport(ctx, treeRoot(ctx, opts), opts, !opts.dryRun);
    });
}
