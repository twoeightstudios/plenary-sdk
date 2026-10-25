import { readFileSync } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { resolveContext, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { CliError, usageError } from "../errors.js";
import { formatTable, toJson } from "../output.js";

interface MediaItem {
  media_id: string;
  media_type: string;
  mime_type: string;
  file_name: string;
  file_size: number;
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

export function registerMedia(program: Command, io: Io): void {
  const media = program.command("media").description("Media library");

  media
    .command("upload")
    .description("Upload one or more files")
    .argument("<files...>")
    .option("--folder <id>", "media folder id")
    .option("--private", "store as a private asset")
    .action(async (files: string[], flags: { folder?: string; private?: boolean }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const uploaded: MediaItem[] = [];
      let failed = 0;
      for (const file of files) {
        let bytes: Buffer;
        try {
          bytes = readFileSync(file);
        } catch (err) {
          throw usageError(`cannot read ${file}: ${(err as Error).message}`);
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
}
