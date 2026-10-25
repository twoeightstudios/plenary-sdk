import type { Command } from "commander";
import { resolveContext, type Context, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { usageError } from "../errors.js";
import { confirm } from "../input.js";
import { formatTable, toJson } from "../output.js";
import { requireSiteKey } from "../entries/client.js";

interface Folder {
  id: string;
  site_key: string;
  parent_id: string | null;
  name: string;
  slug: string;
  path: string;
  entry_count?: number;
  media_count?: number;
}

/**
 * Where a kind of folder lives: a model's content folders on one site, or the
 * media library's, which span every site the credential may read unless one
 * is configured.
 */
interface FolderScope {
  path: string;
  siteKey: string | undefined;
}

export function contentFolders(ctx: Context, model: string): FolderScope {
  return { path: `content/${encodeURIComponent(model)}/folders`, siteKey: requireSiteKey(ctx) };
}

export function mediaFolders(ctx: Context): FolderScope {
  return { path: "media/folders", siteKey: ctx.siteKey };
}

/** "/company/team/" → "/company/team"; "" and "/" → "/". */
function normalizePath(p: string): string {
  const trimmed = p.trim().replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

async function listFolders(ctx: Context, scope: FolderScope): Promise<Folder[]> {
  const res = await request<{ folders: Folder[] }>(ctx, "GET", scope.path, { query: { site_key: scope.siteKey } });
  return res.data.folders;
}

/** The folder an id or a /path names. */
async function findFolder(ctx: Context, scope: FolderScope, ref: string): Promise<Folder> {
  const folders = await listFolders(ctx, scope);
  const byPath = ref.startsWith("/");
  const path = normalizePath(ref);
  const matches = folders.filter((f) => (byPath ? f.path === path : f.id === ref));
  if (matches.length === 0) throw usageError(`no folder ${ref}`);
  if (matches.length > 1) throw usageError(`${ref} is a folder on several sites; pass --site`);
  return matches[0]!;
}

/** The folder id at a path, or null for the root "/". */
export async function folderIdAt(ctx: Context, scope: FolderScope, path: string): Promise<string | null> {
  if (normalizePath(path) === "/") return null;
  return (await findFolder(ctx, scope, normalizePath(path))).id;
}

function registerFolderCommands(parent: Command, io: Io, kind: "content" | "media"): void {
  const scopeFor = (ctx: Context, model: string | undefined) =>
    kind === "content" ? contentFolders(ctx, model!) : mediaFolders(ctx);
  // Content folders belong to a model, so every content command takes one first.
  const withModel = (cmd: Command) => (kind === "content" ? cmd.argument("<model>") : cmd);
  // Commander passes the positional arguments first, then the flags and the command.
  const split = (args: unknown[]) => {
    const cmd = args[args.length - 1] as Command;
    const flags = args[args.length - 2] as Record<string, unknown>;
    const positional = args.slice(0, -2) as string[];
    const model = kind === "content" ? positional.shift() : undefined;
    return { ctx: resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io), model, positional, flags };
  };
  const countHeader = kind === "content" ? "ENTRIES" : "MEDIA";

  withModel(parent.command("list").description("List folders by path")).action(async (...args: unknown[]) => {
    const { ctx, model } = split(args);
    const folders = await listFolders(ctx, scopeFor(ctx, model));
    if (ctx.json) {
      io.stdout.write(toJson(folders) + "\n");
      return;
    }
    const rows = folders.map((f) => [f.id, f.path, f.name, String(f.entry_count ?? f.media_count ?? "")]);
    io.stdout.write(formatTable(rows, ["ID", "PATH", "NAME", countHeader]) + "\n");
  });

  withModel(parent.command("get").description("Print one folder as JSON"))
    .argument("<id-or-path>", "a folder id, or its path such as /company/team")
    .action(async (...args: unknown[]) => {
      const { ctx, model, positional } = split(args);
      io.stdout.write(toJson(await findFolder(ctx, scopeFor(ctx, model), positional[0]!)) + "\n");
    });

  withModel(parent.command("create").description("Create a folder; its parent must exist"))
    .argument("<path>", "the new folder's path, such as /company/team; the last segment is its slug")
    .option("--name <name>", "display name (default: the slug)")
    .action(async (...args: unknown[]) => {
      const { ctx, model, positional, flags } = split(args);
      const scope = scopeFor(ctx, model);
      const path = normalizePath(positional[0]!);
      if (path === "/") throw usageError("the root folder always exists");
      const slug = path.slice(path.lastIndexOf("/") + 1);
      const parentId = await folderIdAt(ctx, scope, path.slice(0, path.lastIndexOf("/")));
      const res = await request<Folder>(ctx, "POST", scope.path, {
        query: { site_key: scope.siteKey },
        body: { parent_id: parentId, name: (flags.name as string | undefined) ?? slug, slug },
      });
      if (ctx.json) io.stdout.write(toJson(res.data) + "\n");
      else io.stdout.write(`created ${res.data.id}  ${res.data.path}\n`);
    });

  withModel(
    parent
      .command("delete")
      .description(`Delete a folder; its sub-folders and ${kind === "content" ? "entries" : "media"} move up to its parent`),
  )
    .argument("<id-or-path>")
    .option("-y, --yes", "do not ask")
    .action(async (...args: unknown[]) => {
      const { ctx, model, positional, flags } = split(args);
      const scope = scopeFor(ctx, model);
      const folder = await findFolder(ctx, scope, positional[0]!);
      await confirm(io, `Delete folder ${folder.path}?`, Boolean(flags.yes));
      await request(ctx, "DELETE", `${scope.path}/${encodeURIComponent(folder.id)}`, {
        query: { site_key: kind === "content" ? scope.siteKey : undefined },
      });
      if (ctx.json) io.stdout.write(toJson({ id: folder.id, deleted: true }) + "\n");
      else io.stdout.write(`deleted ${folder.id}  ${folder.path}\n`);
    });
}

export function registerContentFolders(program: Command, io: Io): void {
  registerFolderCommands(program.command("folders").description("A model's content folders"), io, "content");
}

export function registerMediaFolders(media: Command, io: Io): void {
  registerFolderCommands(media.command("folders").description("Media library folders"), io, "media");
}
