import type { Command } from "commander";
import { PlenaryNotFoundError, type Entry, type ListOptions, type PlenaryClient } from "@plenary/client";
import { resolveContext, type Context, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { CliError, usageError } from "../errors.js";
import { confirm, readObject, readText } from "../input.js";
import { formatTable, toJson } from "../output.js";
import { contentClient, requireSiteKey } from "../entries/client.js";
import { toListOptions, toReadOptions, type ListFlags } from "../entries/query.js";
import { contentFolders, folderIdAt } from "./folders.js";

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

/** The flags every listing command shares, declared once. */
function withListFlags(cmd: Command): Command {
  return cmd
    .option("-w, --where <field=value>", "filter: field=value or field=$op:value (repeatable)", collect, [])
    .option("--filters <json>", "a filter tree (inline JSON, @file, or -); excludes --where")
    .option("-s, --sort <field[:dir]>", "sort field, asc unless :desc (repeatable, in precedence order)", collect, [])
    .option("--limit <n>", "page size")
    .option("--offset <n>", "rows to skip")
    .option("--include <fields>", "comma-separated data fields to return")
    .option("--exclude <fields>", "comma-separated data fields to omit")
    .option("--hydrate <field[=subfields]>", "hydrate a reference field (repeatable)", collect, [])
    .option("--count", "ask for the total and show it");
}

/** The intrinsic flags a create or update accepts beside --data. */
interface WriteFlags {
  data?: string;
  slug?: string;
  folder?: string;
  folderPath?: string;
  note?: string;
  publishAt?: string;
  unpublishAt?: string;
}

function withWriteFlags(cmd: Command): Command {
  return cmd
    .option("-d, --data <json>", "the field values as a JSON object (inline, @file, or -)")
    .option("--slug <slug>")
    .option("--folder <id>", "content folder id")
    .option("--folder-path <path>", "content folder path, such as /company (instead of --folder; / is the root)")
    .option("--note <text>", "revision note (required by models with Require Change Notes)")
    .option("--publish-at <iso>", "schedule a publish")
    .option("--unpublish-at <iso>", "schedule an unpublish");
}

/** The write body the Content API takes. */
interface EntryBody {
  fields: Record<string, unknown>;
  slug?: string;
  locale?: string;
  folder_id?: string | null;
  publish_at?: string | null;
  unpublish_at?: string | null;
  note?: string;
}

// --include narrows the response to the fields it names, so any column may be
// missing from a row and prints blank.
function entryRow(e: Partial<Entry>): string[] {
  return [e.id ?? "", statusLabel(e), e.slug ?? "", e.title ?? "", e.updated_at ?? ""];
}

/** The status column: a published entry with changes pending is `published*`. */
function statusLabel(e: Partial<Entry>): string {
  return `${e.status ?? ""}${e.draft ? "*" : ""}`;
}

const ENTRY_HEADER = ["ID", "STATUS", "SLUG", "TITLE", "UPDATED"];

/** One row of GET content/{model}/entries/archived: read off the entry's delete revision. */
interface ArchivedEntry {
  id: string;
  revision_id: string;
  title: string | null;
  slug: string | null;
  archived_at: string;
  actor: { label: string };
}

const PAGE = 100;

/** Every entry matching the options, one page at a time. */
async function* pageAll(client: PlenaryClient, model: string, opts: ListOptions): AsyncGenerator<Entry> {
  const limit = opts.limit ?? PAGE;
  let offset = opts.offset ?? 0;
  for (;;) {
    const { items } = await client.listEntries(model, { ...opts, limit, offset, count: false });
    for (const e of items) yield e;
    if (items.length < limit) return;
    offset += items.length;
  }
}

async function publish(ctx: Context, id: string, action: "publish" | "unpublish"): Promise<Entry> {
  return (await request<Entry>(ctx, "POST", `content/${encodeURIComponent(id)}/${action}`)).data;
}

export function registerEntries(program: Command, io: Io): void {
  const entries = program.command("entries").description("Content entries");

  withListFlags(entries.command("list").description("List a model's entries").argument("<model>")).action(
    async (model: string, flags: ListFlags, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const client = await contentClient(ctx);
      const result = await client.listEntries(model, await toListOptions(flags, io.stdin));
      // A singleton model's collection route answers with its one entry, not a list.
      if (!Array.isArray(result.items)) {
        throw usageError(`${model} is a singleton; use 'plenary entries get ${model}'`);
      }
      if (ctx.json) {
        io.stdout.write(toJson(result) + "\n");
        return;
      }
      io.stdout.write(formatTable(result.items.map(entryRow), ENTRY_HEADER) + "\n");
      if (result.total !== undefined) io.stdout.write(`${result.items.length} of ${result.total}\n`);
    },
  );

  entries
    .command("get")
    .description("Print one entry as JSON; omit the slug for a singleton")
    .argument("<model>")
    .argument("[slug-or-id]")
    .option("--include <fields>")
    .option("--exclude <fields>")
    .option("--hydrate <field[=subfields]>", "hydrate a reference field (repeatable)", collect, [])
    .action(async (model: string, slug: string | undefined, flags: ListFlags, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const client = await contentClient(ctx);
      const opts = await toReadOptions(flags);
      const entry = slug === undefined ? await client.getSingleton(model, opts) : await client.getEntry(model, slug, opts);
      io.stdout.write(toJson(entry) + "\n");
    });

  withWriteFlags(entries.command("create").description("Create a draft entry").argument("<model>"))
    .option("--publish", "publish it right after creating")
    .action(async (model: string, flags: WriteFlags & { publish?: boolean }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const siteKey = requireSiteKey(ctx);
      if (flags.data === undefined) throw usageError("--data is required");
      const body: EntryBody = { fields: await readObject(flags.data, io.stdin) };
      if (ctx.locale) body.locale = ctx.locale;
      applyWriteFlags(body, flags);
      await applyFolderPath(ctx, model, body, flags);
      let entry = (
        await request<Entry>(ctx, "POST", `content/${encodeURIComponent(model)}`, { query: { site_key: siteKey }, body })
      ).data;
      if (flags.publish) entry = await publish(ctx, entry.id, "publish");
      report(ctx, entry, "created");
    });

  withWriteFlags(
    entries
      .command("update")
      .description("Update an entry: --data is merged into its fields (a null removes one)")
      .argument("<model>")
      .argument("<slug-or-id>"),
  )
    .option("--publish", "publish it right after updating (on a published entry, publish the pending changes)")
    .addHelpText(
      "after",
      `
On a published entry the update is saved as pending changes and the live
copy stays as it was until the entry is published again; --data is then
merged into the pending copy. --publish makes the change live in a second
call.`,
    )
    .action(async (model: string, slug: string, flags: WriteFlags & { publish?: boolean }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const client = await contentClient(ctx);
      const current = await client.getEntry(model, slug);
      // Pending changes are what the editor last saved, so they are what --data
      // merges into; carrying the live copy forward would silently drop them.
      const working = current.draft ?? current;
      const fields: Record<string, unknown> = { ...working.data };
      if (flags.data !== undefined) {
        for (const [k, v] of Object.entries(await readObject(flags.data, io.stdin))) {
          if (v === null) delete fields[k];
          else fields[k] = v;
        }
      }
      // PUT replaces the whole entry, so everything not being changed is carried.
      const body: EntryBody = {
        fields,
        slug: working.slug ?? undefined,
        locale: current.locale ?? undefined,
        folder_id: current.folder_id,
        publish_at: current.publish_at,
        unpublish_at: current.unpublish_at,
      };
      applyWriteFlags(body, flags);
      await applyFolderPath(ctx, model, body, flags);
      let entry = (await request<Entry>(ctx, "PUT", `content/${encodeURIComponent(current.id)}`, { body })).data;
      if (flags.publish) entry = await publish(ctx, entry.id, "publish");
      report(ctx, entry, "updated");
    });

  entries
    .command("archive")
    .description("Archive an entry (restorable from the console's Archived view while the model tracks revisions)")
    .argument("<id>")
    .option("--note <text>", "revision note")
    .option("-y, --yes", "do not ask")
    .action(async (id: string, flags: { note?: string; yes?: boolean }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      await confirm(io, `Archive entry ${id}?`, Boolean(flags.yes));
      await request(ctx, "DELETE", `content/${encodeURIComponent(id)}`, { query: { note: flags.note } });
      if (ctx.json) io.stdout.write(toJson({ id, archived: true }) + "\n");
      else io.stdout.write(`archived ${id}\n`);
    });

  // `delete` archived until 1.2; it now purges, so for this release it insists on
  // --permanent rather than silently turning an old script's archive into a purge.
  entries
    .command("delete")
    .description("Permanently delete an entry and its revision history (a live or an archived one); cannot be undone")
    .argument("<id>")
    .option("--permanent", "required this release: delete used to archive, which is now 'entries archive'")
    .option("-y, --yes", "do not ask")
    .action(async (id: string, flags: { permanent?: boolean; yes?: boolean }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      if (!flags.permanent) {
        throw usageError(
          "entries delete now deletes permanently: pass --permanent, or use 'plenary entries archive' for what delete did before",
        );
      }
      await confirm(io, `Permanently delete entry ${id} and its history? This cannot be undone.`, Boolean(flags.yes));
      await request(ctx, "DELETE", `content/${encodeURIComponent(id)}`, { query: { permanent: "true" } });
      if (ctx.json) io.stdout.write(toJson({ id, deleted: true }) + "\n");
      else io.stdout.write(`deleted ${id}\n`);
    });

  entries
    .command("archived")
    .description("List a model's archived entries, newest first")
    .argument("<model>")
    .option("--limit <n>", "page size (max 200)")
    .option("--offset <n>", "rows to skip")
    .action(async (model: string, flags: { limit?: string; offset?: string }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const siteKey = requireSiteKey(ctx);
      const res = await request<ArchivedEntry[]>(ctx, "GET", `content/${encodeURIComponent(model)}/entries/archived`, {
        query: { site_key: siteKey, limit: flags.limit, offset: flags.offset },
      });
      if (ctx.json) {
        io.stdout.write(toJson(res.data) + "\n");
        return;
      }
      const rows = res.data.map((r) => [r.id, r.slug ?? "", r.title ?? "", r.archived_at, r.actor.label]);
      io.stdout.write(formatTable(rows, ["ID", "SLUG", "TITLE", "ARCHIVED", "BY"]) + "\n");
      const total = res.headers.get("X-Total-Count");
      if (total !== null) io.stdout.write(`${res.data.length} of ${total}\n`);
    });

  entries
    .command("restore")
    .description("Restore an archived entry; it comes back as a draft under its original id")
    .argument("<id>")
    .option("--note <text>", "revision note")
    .action(async (id: string, flags: { note?: string }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      // An archived entry is one whose newest revision is its delete; the
      // restore route takes that revision, not the entry.
      const [newest] = (
        await request<{ id: string; action: string }[]>(ctx, "GET", `content/${encodeURIComponent(id)}/revisions`, {
          query: { limit: "1" },
        })
      ).data;
      if (!newest) throw usageError(`entry ${id} has no history to restore from`);
      if (newest.action !== "delete") {
        throw usageError(`entry ${id} is not archived: its newest revision is a ${newest.action}`);
      }
      const entry = (
        await request<Entry>(ctx, "POST", `revisions/${encodeURIComponent(newest.id)}/restore`, {
          body: flags.note === undefined ? {} : { note: flags.note },
        })
      ).data;
      report(ctx, entry, "restored");
    });

  entries
    .command("publish")
    .description("Publish an entry now; on a published entry, make its pending changes live")
    .argument("<id>")
    .action(async (id: string, _flags: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      report(ctx, await publish(ctx, id, "publish"), "published");
    });

  entries
    .command("unpublish")
    .description("Unpublish an entry now")
    .argument("<id>")
    .option("--draft <merge|discard>", "with changes pending: keep them as the draft's content (merge) or drop them (discard)")
    .action(async (id: string, flags: { draft?: string }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const entry = (
        await request<Entry>(ctx, "POST", `content/${encodeURIComponent(id)}/unpublish`, { query: { draft: flags.draft } })
      ).data;
      report(ctx, entry, "unpublished");
    });

  entries
    .command("discard")
    .description("Drop the pending changes on a published entry, leaving the live copy as it is")
    .argument("<id>")
    .option("--note <text>", "revision note")
    .action(async (id: string, flags: { note?: string }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const entry = (
        await request<Entry>(ctx, "DELETE", `content/${encodeURIComponent(id)}/draft`, { query: { note: flags.note } })
      ).data;
      report(ctx, entry, "discarded");
    });

  withListFlags(
    entries.command("export").description("Write every matching entry to stdout as NDJSON").argument("<model>"),
  ).action(async (model: string, flags: ListFlags, cmd: Command) => {
    const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
    const client = await contentClient(ctx);
    for await (const e of pageAll(client, model, await toListOptions(flags, io.stdin))) {
      io.stdout.write(JSON.stringify(e) + "\n");
    }
  });

  entries
    .command("import")
    .description("Create one entry per NDJSON line (exported entries or {fields, slug, …} bodies)")
    .argument("<model>")
    .argument("<file>", "a file, or - for stdin")
    .option("--publish", "publish each entry after writing it")
    .option("--upsert", "update the entry with the line's slug when it exists, instead of failing")
    .addHelpText(
      "after",
      `
Every line is tried; a line that fails is reported with its number and the
run continues, exiting 1 at the end if any failed.

With --upsert a line is matched by its slug (unique per site, model and
locale), so a seed file can be imported again. A match has its fields
replaced by the line's; the slug, folder and schedule it doesn't state are
kept. A line without a slug fails.`,
    )
    .action(async (model: string, file: string, flags: { publish?: boolean; upsert?: boolean }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const siteKey = requireSiteKey(ctx);
      const client = flags.upsert ? await contentClient(ctx) : undefined;
      const text = await readText(file === "-" ? "-" : `@${file}`, io.stdin);
      let failed = 0;
      let updated = 0;
      let n = 0;
      for (const raw of text.split("\n")) {
        const line = raw.trim();
        if (line === "") continue;
        n++;
        try {
          const body = importBody(JSON.parse(line) as Record<string, unknown>, ctx);
          const current = client && (await findBySlug(client, model, body));
          let entry = current
            ? (
                await request<Entry>(ctx, "PUT", `content/${encodeURIComponent(current.id)}`, {
                  body: {
                    slug: current.slug ?? undefined,
                    locale: current.locale ?? undefined,
                    folder_id: current.folder_id,
                    publish_at: current.publish_at,
                    unpublish_at: current.unpublish_at,
                    ...body,
                  },
                })
              ).data
            : (
                await request<Entry>(ctx, "POST", `content/${encodeURIComponent(model)}`, {
                  query: { site_key: siteKey },
                  body,
                })
              ).data;
          if (current) updated++;
          if (flags.publish) entry = await publish(ctx, entry.id, "publish");
          io.stdout.write(`ok    ${entry.id}${entry.slug ? `  ${entry.slug}` : ""}${current ? "  (updated)" : ""}\n`);
        } catch (err) {
          failed++;
          const why = err instanceof Error ? (err as { code?: string }).code ?? err.message : String(err);
          io.stdout.write(`fail  line ${n}: ${why}\n`);
        }
      }
      io.stderr.write(`${n - failed - updated} created, ${updated ? `${updated} updated, ` : ""}${failed} failed\n`);
      if (failed) throw new CliError("", 1);
    });
}

function applyWriteFlags(body: EntryBody, flags: WriteFlags): void {
  if (flags.slug !== undefined) body.slug = flags.slug;
  if (flags.folder !== undefined) body.folder_id = flags.folder;
  if (flags.publishAt !== undefined) body.publish_at = flags.publishAt;
  if (flags.unpublishAt !== undefined) body.unpublish_at = flags.unpublishAt;
  if (flags.note !== undefined) body.note = flags.note;
}

/** --folder-path resolved against the model's folders; "/" moves the entry to the root. */
async function applyFolderPath(ctx: Context, model: string, body: EntryBody, flags: WriteFlags): Promise<void> {
  if (flags.folderPath === undefined) return;
  if (flags.folder !== undefined) throw usageError("pass --folder or --folder-path, not both");
  body.folder_id = await folderIdAt(ctx, contentFolders(ctx, model), flags.folderPath);
}

/** An exported entry (`data`) or a bare write body (`fields`) → the write body. */
function importBody(line: Record<string, unknown>, ctx: Context): EntryBody {
  if ("fields" in line) return line as unknown as EntryBody;
  if (!("data" in line)) throw usageError("expected an object with fields or data");
  const e = line as Partial<Entry>;
  const body: EntryBody = { fields: (e.data ?? {}) as Record<string, unknown> };
  if (e.slug) body.slug = e.slug;
  if (e.locale ?? ctx.locale) body.locale = e.locale ?? ctx.locale;
  if (e.folder_id) body.folder_id = e.folder_id;
  if (e.publish_at) body.publish_at = e.publish_at;
  if (e.unpublish_at) body.unpublish_at = e.unpublish_at;
  return body;
}

/** The entry an upserted line names by slug, or undefined when there is none yet. */
async function findBySlug(client: PlenaryClient, model: string, body: EntryBody): Promise<Entry | undefined> {
  if (!body.slug) throw usageError("--upsert needs a slug on every line");
  try {
    return await client.getEntry(model, body.slug, body.locale ? { locale: body.locale } : {});
  } catch (err) {
    if (err instanceof PlenaryNotFoundError) return undefined;
    throw err;
  }
}

function report(ctx: Context, entry: Entry, verb: string): void {
  if (ctx.json) ctx.io.stdout.write(toJson(entry) + "\n");
  else ctx.io.stdout.write(`${verb} ${entry.id}${entry.slug ? `  ${entry.slug}` : ""}  (${statusLabel(entry)})\n`);
}
