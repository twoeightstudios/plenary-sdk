import path from "node:path";
import type { Command } from "commander";
import { resolveContext, type Context, type GlobalOptions, type Io } from "../config.js";
import { PlenaryError } from "@plenary/client";
import { request, type ApiResponse, type RequestOptions } from "../api/http.js";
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
  allSites?: boolean;
}

/**
 * The site whose tree the command moves: the configured one (--site,
 * PLENARY_SITE_KEY, plenary.json) unless --all-sites asks for the whole
 * instance. Roles belong to a site, so only a site's tree holds them.
 */
function siteOf(ctx: Context, opts: DirOption): string | undefined {
  return opts.allSites ? undefined : ctx.siteKey;
}

function kindsOf(opts: DirOption, site?: string): Kind[] {
  let kinds: Kind[];
  try {
    kinds = parseKinds(opts.only);
  } catch (err) {
    throw usageError(`--only: ${(err as Error).message}`);
  }
  if (site) return kinds;
  if (opts.only && opts.only !== "all" && kinds.includes("roles")) {
    throw usageError("roles belong to a site and are not part of the instance-wide tree; drop --all-sites");
  }
  return kinds.filter((k) => k !== "roles");
}

/**
 * A server that predates per-site trees ignores site_key and answers for the
 * whole instance, so the echo is what says the answer is the site's alone.
 */
function isSiteAnswer(data: { site_key?: string }, site: string | undefined): boolean {
  return !site || data.site_key === site;
}

const UNSCOPED_SERVER = (site: string) =>
  `this server predates per-site metadata: it answered for every site, not just ${site}`;

/** `--dir` is relative to the cwd; the configured directory to the config file. */
function treeRoot(ctx: Context, opts: DirOption): string {
  return opts.dir ? path.resolve(ctx.io.cwd, opts.dir) : path.resolve(ctx.projectRoot, ctx.metadataDir);
}

function readTreeOrFail(root: string, kinds: Kind[]): YamlFile[] {
  const files = filterKinds(readTree(root), kinds);
  if (files.length === 0) throw usageError(`no YAML files under ${root}/{${kinds.join(",")}}`);
  return files;
}

const OLDER_SERVER =
  "this server predates the whole-tree metadata endpoints: it can sync models and forms only";

/**
 * The whole-tree route, falling back to the models-only one a server from
 * without them has, so an older instance keeps working for models and
 * forms. Roles, sites and --prune have nowhere to go there and are refused
 * with a message rather than a bare 404.
 */
async function metadataRequest<T>(
  ctx: Context,
  method: "GET" | "POST",
  opts: RequestOptions,
  needsWholeTree: boolean,
): Promise<ApiResponse<T>> {
  const path = method === "GET" ? "metadata" : "metadata/import";
  try {
    return await request<T>(ctx, method, path, opts);
  } catch (err) {
    if (!(err instanceof PlenaryError) || err.status !== 404 || err.code !== "http_404") throw err;
    if (needsWholeTree) throw usageError(OLDER_SERVER);
    const fallback = method === "GET" ? "metadata/models" : "metadata/models/import";
    return request<T>(ctx, method, fallback, opts);
  }
}

/**
 * Both diff and push: the plan is always previewed first, and a push with
 * --prune is confirmed against that preview before anything is deleted.
 */
async function runImport(ctx: Context, root: string, opts: DirOption, apply: boolean): Promise<void> {
  const site = siteOf(ctx, opts);
  const kinds = kindsOf(opts, site);
  const files = readTreeOrFail(root, kinds);
  const prune = Boolean(opts.prune);
  const body = { files, apply: false, prune };
  const query = site ? { site_key: site } : undefined;
  const wholeTree = prune || files.some((f) => !/^(models|forms)\//.test(f.path));
  let res = await metadataRequest<ImportResult>(ctx, "POST", { body, query }, wholeTree);
  // Pruning against a server that ignored the site would delete every other
  // site's models; refuse before anything is applied.
  if (!isSiteAnswer(res.data, site)) {
    if (prune) throw usageError(`${UNSCOPED_SERVER(site!)}; --prune would delete other sites' models (use --all-sites if that is meant)`);
    ctx.io.stderr.write(`warning: ${UNSCOPED_SERVER(site!)}\n`);
  }
  const deletes = res.data.changes.filter((c) => c.action === "delete");

  if (apply) {
    if (deletes.length > 0) {
      if (!ctx.json) ctx.io.stdout.write(formatPlan(res.data, Boolean(opts.verbose)) + "\n");
      await confirm(ctx.io, `Delete ${deletes.length} ${deletes.length === 1 ? "entity" : "entities"} from the instance?`, Boolean(opts.yes));
    }
    res = await metadataRequest<ImportResult>(ctx, "POST", { body: { ...body, apply: true }, query }, wholeTree);
  }
  if (ctx.json) ctx.io.stdout.write(toJson(res.data) + "\n");
  else ctx.io.stdout.write(formatPlan(res.data, Boolean(opts.verbose)) + "\n");
}

const onlyOption = ["--only <kinds>", "comma list of models, forms, roles, sites (default: all)"] as const;
const allSitesOption = ["--all-sites", "the whole instance, not just the configured site (no roles)"] as const;

export function registerMetadata(program: Command, io: Io): void {
  const metadata = program
    .command("metadata")
    .description("Keep a directory of model and form YAML in step with the instance")
    .addHelpText(
      "after",
      `
The tree is models/, forms/, roles/ and sites/ under the metadata directory
("metadataDir" in plenary.json, default ./plenary), one <key>.yaml per
entity. With a site configured (--site, PLENARY_SITE_KEY or "siteKey" in
plenary.json) the tree is that site's alone: its models, forms, roles and
site file, and --prune deletes only within it. --all-sites moves the whole
instance, which holds no roles. Models and forms need an API key or a
session; roles need a super user session and sites a session that may update
them (plenary login). See docs/CLI.md.`,
    );

  metadata
    .command("pull")
    .description("Write every model, form, role and site the credential may read into the directory")
    .option("--dir <path>", "metadata directory (default: the configured one)")
    .option(...onlyOption)
    .option(...allSitesOption)
    .action(async (opts: DirOption, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const root = treeRoot(ctx, opts);
      const site = siteOf(ctx, opts);
      const kinds = kindsOf(opts, site);
      const wholeTree = kinds.some((k) => k === "roles" || k === "sites") && Boolean(opts.only);
      const res = await metadataRequest<{ files: YamlFile[]; omitted?: string[]; site_key?: string }>(
        ctx,
        "GET",
        { query: { only: kinds.join(","), ...(site ? { site_key: site } : {}) } },
        wholeTree,
      );
      // Writing every site's models into one site's repository is never what
      // a pull meant, and a later push --prune would then own them.
      if (!isSiteAnswer(res.data, site)) throw usageError(`${UNSCOPED_SERVER(site!)}; pull with --all-sites for the whole instance`);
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
    .option(...allSitesOption)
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
    .option(...allSitesOption)
    .option("--prune", "also delete entities absent from the directory, within the kinds (and site) it holds")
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
