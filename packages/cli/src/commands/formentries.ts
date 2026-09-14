import type { Command } from "commander";
import { resolveContext, type Context, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { formatTable, toJson } from "../output.js";
import { toListOptions, type ListFlags } from "../entries/query.js";
import type { ListOptions } from "@plenary/client";

interface FormEntry {
  id: string;
  form_key: string;
  site_key: string;
  status: string;
  created_at: string;
  data: Record<string, unknown>;
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

/**
 * Form-entry lists take the Content API's query engine, but not through
 * @plenary/client (which is the public delivery surface), so the options are
 * compiled to a query string here with the same rules.
 */
function toQuery(ctx: Context, opts: ListOptions): Record<string, string> {
  const q: Record<string, string> = {};
  if (ctx.siteKey) q.site_key = ctx.siteKey;
  for (const [field, value] of Object.entries(opts.where ?? {})) {
    if (typeof value === "object" && value !== null) {
      for (const [op, v] of Object.entries(value as Record<string, unknown>)) {
        q[`where:${field}.${op}`] = Array.isArray(v) ? v.join(",") : String(v);
      }
    } else {
      q[`where:${field}`] = String(value);
    }
  }
  if (opts.filters) q.filters = JSON.stringify(opts.filters);
  for (const [field, dir] of Object.entries(opts.sort ?? {})) q[`sort:${field}`] = dir;
  if (opts.limit !== undefined) q.limit = String(opts.limit);
  if (opts.offset !== undefined) q.offset = String(opts.offset);
  if (opts.count) q.count = "true";
  return q;
}

const PAGE = 100;

export function registerFormEntries(forms: Command, io: Io): void {
  const entries = forms.command("entries").description("Form entries (what visitors submitted)");

  const listFlags = (cmd: Command) =>
    cmd
      .option("-w, --where <field=value>", "filter: field=value or field=$op:value (repeatable)", collect, [])
      .option("--filters <json>", "a filter tree (inline JSON, @file, or -)")
      .option("-s, --sort <field[:dir]>", "sort field, asc unless :desc (repeatable)", collect, [])
      .option("--limit <n>")
      .option("--offset <n>")
      .option("--count", "ask for the total and show it");

  listFlags(entries.command("list").description("List a form's entries").argument("<form>")).action(
    async (form: string, flags: ListFlags, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const opts = await toListOptions(flags, io.stdin);
      const res = await request<FormEntry[]>(ctx, "GET", `forms/${encodeURIComponent(form)}/entries`, {
        query: toQuery(ctx, opts),
      });
      const total = res.headers.get("X-Total-Count");
      if (ctx.json) {
        io.stdout.write(toJson({ items: res.data, ...(total !== null ? { total: Number(total) } : {}) }) + "\n");
        return;
      }
      const rows = res.data.map((e) => [e.id, e.status, e.site_key, e.created_at, summary(e.data)]);
      io.stdout.write(formatTable(rows, ["ID", "STATUS", "SITE", "CREATED", "DATA"]) + "\n");
      if (total !== null) io.stdout.write(`${res.data.length} of ${total}\n`);
    },
  );

  listFlags(entries.command("export").description("Write every matching entry to stdout as NDJSON").argument("<form>")).action(
    async (form: string, flags: ListFlags, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const opts = await toListOptions(flags, io.stdin);
      const limit = opts.limit ?? PAGE;
      let offset = opts.offset ?? 0;
      for (;;) {
        const res = await request<FormEntry[]>(ctx, "GET", `forms/${encodeURIComponent(form)}/entries`, {
          query: toQuery(ctx, { ...opts, limit, offset, count: false }),
        });
        for (const e of res.data) io.stdout.write(JSON.stringify(e) + "\n");
        if (res.data.length < limit) return;
        offset += res.data.length;
      }
    },
  );
}

/** The first few values, for a glance at what was submitted. */
function summary(data: Record<string, unknown>): string {
  return Object.entries(data)
    .slice(0, 3)
    .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)
    .join(" ");
}
