import { readFileSync } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { resolveContext, type Context, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { CliError, usageError } from "../errors.js";
import { formatTable, toJson } from "../output.js";
import { folderIdAt, mediaFolders, registerMediaFolders } from "./folders.js";

interface MediaItem {
  media_id: string;
  media_type: string;
  mime_type: string;
  file_name: string;
  file_size: number;
  folder_id: string | null;
  path: string;
  visibility: string;
  original_url: string;
  created_at: string;
}

// The server sniffs the bytes itself; the declared part type is a hint for it
// and for anything in between, so a file goes out as what its extension says.
const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".bmp": "image/bmp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".ogv": "video/ogg",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
  ".pdf": "application/pdf",
  ".zip": "application/zip",
  ".txt": "text/plain",
  ".csv": "text/csv",
};

export function mimeForFile(file: string): string {
  return MIME_BY_EXT[path.extname(file).toLowerCase()] ?? "application/octet-stream";
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The asset already uploaded under this file name to this folder (the root without one), if any. */
async function findExisting(ctx: Context, name: string, folder: string | undefined): Promise<MediaItem | undefined> {
  // search is a case-insensitive regex over file name and caption, so it is
  // anchored and escaped here and the exact match picked out below.
  const pattern = `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`;
  const res = await request<MediaItem[]>(ctx, "GET", "media", {
    query: { search: pattern, site_key: ctx.siteKey, limit: "100" },
  });
  return res.data.find((m) => m.file_name === name && (m.folder_id ?? undefined) === folder);
}

interface UploadFlags {
  folder?: string;
  folderPath?: string;
  private?: boolean;
  skipExisting?: boolean;
}

export function registerMedia(program: Command, io: Io): void {
  const media = program.command("media").description("Media library");

  media
    .command("upload")
    .description("Upload one or more files")
    .argument("<files...>")
    .option("--folder <id>", "media folder id")
    .option("--folder-path <path>", "media folder path, such as /brand/logos (instead of --folder)")
    .option("--private", "store as a private asset")
    .option("--skip-existing", "skip a file whose name is already in the folder")
    .action(async (files: string[], flags: UploadFlags, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      if (flags.folderPath !== undefined) {
        if (flags.folder !== undefined) throw usageError("pass --folder or --folder-path, not both");
        flags.folder = (await folderIdAt(ctx, mediaFolders(ctx), flags.folderPath)) ?? undefined;
      }
      const uploaded: MediaItem[] = [];
      let failed = 0;
      for (const file of files) {
        let bytes: Buffer;
        try {
          bytes = readFileSync(file);
        } catch (err) {
          throw usageError(`cannot read ${file}: ${(err as Error).message}`);
        }
        if (flags.skipExisting) {
          const existing = await findExisting(ctx, path.basename(file), flags.folder);
          if (existing) {
            uploaded.push(existing);
            if (!ctx.json) io.stdout.write(`${existing.media_id}  ${existing.file_name}  (exists)\n`);
            continue;
          }
        }
        const form = new FormData();
        form.append("upload_file", new Blob([new Uint8Array(bytes)], { type: mimeForFile(file) }), path.basename(file));
        if (ctx.siteKey) form.append("site_key", ctx.siteKey);
        if (flags.folder) form.append("folder_id", flags.folder);
        if (flags.private) form.append("visibility", "private");
        try {
          const res = await request<MediaItem>(ctx, "POST", "media", { form });
          uploaded.push(res.data);
          if (!ctx.json) io.stdout.write(`${res.data.media_id}  ${res.data.file_name}\n`);
        } catch (err) {
          if (files.length === 1) throw err;
          failed++;
          const code = (err as { code?: string }).code ?? (err as Error).message;
          io.stdout.write(`fail  ${file}: ${code}\n`);
        }
      }
      if (ctx.json) io.stdout.write(toJson(uploaded) + "\n");
      if (failed) throw new CliError("", 1);
    });

  media
    .command("list")
    .description("List media")
    .option("--search <text>", "match file names and captions")
    .option("--path <prefix>", "only assets under this folder path")
    .option("--limit <n>")
    .option("--page <n>")
    .action(async (flags: { search?: string; path?: string; limit?: string; page?: string }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const res = await request<MediaItem[]>(ctx, "GET", "media", {
        query: { search: flags.search, path_prefix: flags.path, limit: flags.limit, page: flags.page },
      });
      if (ctx.json) {
        io.stdout.write(toJson(res.data) + "\n");
        return;
      }
      const rows = res.data.map((m) => [m.media_id, m.media_type, m.file_name, size(m.file_size), m.path, m.visibility]);
      io.stdout.write(formatTable(rows, ["ID", "TYPE", "FILE", "SIZE", "PATH", "VISIBILITY"]) + "\n");
    });

  media
    .command("get")
    .description("Print one media item as JSON")
    .argument("<id>")
    .action(async (id: string, _flags: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const res = await request(ctx, "GET", `media/${encodeURIComponent(id)}`);
      io.stdout.write(toJson(res.data) + "\n");
    });

  registerMediaFolders(media, io);
}
