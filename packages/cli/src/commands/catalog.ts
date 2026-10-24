import type { Command } from "commander";
import { resolveContext, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { formatTable, toJson } from "../output.js";

interface CatalogItem {
  id: string;
  key: string;
  kind: string;
  name_singular: string;
  active: boolean;
  fields_count: number;
  site_key?: string;
}

interface CatalogField {
  key: string;
  name: string;
  type: string;
  required: boolean;
  localized: boolean;
}

interface CatalogDetail extends CatalogItem {
  name_plural: string;
  description?: string;
  private: boolean;
  fields: CatalogField[];
  transformers?: unknown[];
  entry_count?: number;
}

/**
 * A model key is unique within its site only, so the configured site, when
 * there is one, narrows a list and says which model a key names.
 */
function siteQuery(siteKey: string | undefined) {
  return siteKey ? { query: { site_key: siteKey } } : undefined;
}

/** `models` and `forms` are the same surface at two paths. */
export function registerCatalog(program: Command, io: Io, name: "models" | "forms"): Command {
  const group = program.command(name).description(name === "models" ? "Content models and objects" : "Forms");

  group
    .command("list")
    .description(`List ${name}`)
    .action(async (_opts: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const res = await request<CatalogItem[]>(ctx, "GET", name, siteQuery(ctx.siteKey));
      if (ctx.json) {
        io.stdout.write(toJson(res.data) + "\n");
        return;
      }
      const rows = res.data.map((m) => [
        m.key,
        m.kind,
        m.name_singular,
        String(m.fields_count),
        m.active ? "" : "inactive",
      ]);
      io.stdout.write(formatTable(rows, ["KEY", "KIND", "NAME", "FIELDS", ""]) + "\n");
    });

  group
    .command("get")
    .description(`Show one of the ${name} by key or id`)
    .argument("<key>")
    .option("--yaml", "print the YAML file the metadata commands use")
    .action(async (key: string, opts: { yaml?: boolean }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const res = await request<CatalogDetail>(ctx, "GET", `${name}/${encodeURIComponent(key)}`, siteQuery(ctx.siteKey));
      const m = res.data;
      if (opts.yaml) {
        const yaml = await request<string>(ctx, "GET", `${name}/${m.id}/yaml`);
        io.stdout.write(yaml.data.endsWith("\n") ? yaml.data : yaml.data + "\n");
        return;
      }
      if (ctx.json) {
        io.stdout.write(toJson(m) + "\n");
        return;
      }
      const head = [
        ["Key", m.key],
        ["Kind", m.kind],
        ["Name", `${m.name_singular} / ${m.name_plural}`],
        ["Id", m.id],
        ["Site", m.site_key || "-"],
        ["Active", m.active ? "yes" : "no"],
      ];
      if (m.description) head.push(["Description", m.description]);
      if (m.entry_count !== undefined) head.push(["Entries", String(m.entry_count)]);
      const fields = m.fields.map((f) => [
        f.key,
        f.type,
        f.name,
        [f.required ? "required" : "", f.localized ? "localized" : ""].filter(Boolean).join(", "),
      ]);
      io.stdout.write(
        formatTable(head) + "\n\n" + formatTable(fields, ["FIELD", "TYPE", "NAME", ""]) + "\n",
      );
    });

  return group;
}
