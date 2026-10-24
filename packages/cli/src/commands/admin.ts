import type { Command } from "commander";
import { resolveContext, type GlobalOptions, type Io } from "../config.js";
import { request } from "../api/http.js";
import { usageError } from "../errors.js";
import { confirm } from "../input.js";
import { formatTable, toJson } from "../output.js";

interface Site {
  key: string;
  name: string;
  is_active: boolean;
  default_locale: string;
  locales: string[];
  timezone: string;
}

interface RoleItem {
  key: string;
  name: string;
  description: string | null;
  is_system: boolean;
  grant_count: number;
  assigned_user_count: number;
}

interface Grant {
  key: string;
  site_key?: string;
  content_model_id?: string;
}

interface Role extends Omit<RoleItem, "grant_count" | "assigned_user_count"> {
  grants: Grant[];
}

interface ApiKeyItem {
  id: string;
  name: string;
  key_type: string;
  is_active: boolean;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
}

interface ApiKeyCreated extends ApiKeyItem {
  key: string;
}

function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}

/** `content:entries:read`, optionally `,site=<key>` and `,model=<uuid>`. */
export function parseGrant(spec: string): Grant {
  const [key, ...filters] = spec.split(",").map((s) => s.trim());
  if (!key) throw usageError(`invalid --grant "${spec}"`);
  const grant: Grant = { key };
  for (const f of filters) {
    const [name, value] = f.split("=");
    if (name === "site" && value) grant.site_key = value;
    else if (name === "model" && value) grant.content_model_id = value;
    else throw usageError(`invalid --grant "${spec}": expected key[,site=<key>][,model=<uuid>]`);
  }
  return grant;
}

export function registerAdmin(program: Command, io: Io): void {
  program
    .command("sites")
    .description("Sites")
    .command("list")
    .description("List sites")
    .action(async (_flags: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const res = await request<Site[]>(ctx, "GET", "sites");
      if (ctx.json) {
        io.stdout.write(toJson(res.data) + "\n");
        return;
      }
      const rows = res.data.map((s) => [
        s.key,
        s.name,
        s.default_locale,
        s.locales.join(","),
        s.timezone,
        s.is_active ? "" : "inactive",
      ]);
      io.stdout.write(formatTable(rows, ["KEY", "NAME", "DEFAULT", "LOCALES", "TIMEZONE", ""]) + "\n");
    });

  const roles = program.command("roles").description("Roles (needs a user session)");
  roles
    .command("list")
    .description("List roles")
    .action(async (_flags: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const res = await request<RoleItem[]>(ctx, "GET", "roles", { auth: "session" });
      if (ctx.json) {
        io.stdout.write(toJson(res.data) + "\n");
        return;
      }
      const rows = res.data.map((r) => [
        r.key,
        r.name,
        String(r.grant_count),
        String(r.assigned_user_count),
        r.is_system ? "system" : "",
      ]);
      io.stdout.write(formatTable(rows, ["KEY", "NAME", "GRANTS", "USERS", ""]) + "\n");
    });
  roles
    .command("get")
    .description("Show a role and its grants")
    .argument("<key>")
    .action(async (key: string, _flags: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const res = await request<Role>(ctx, "GET", `roles/${encodeURIComponent(key)}`, { auth: "session" });
      if (ctx.json) {
        io.stdout.write(toJson(res.data) + "\n");
        return;
      }
      const r = res.data;
      const head = [
        ["Key", r.key],
        ["Name", r.name],
        ["System", r.is_system ? "yes" : "no"],
      ];
      if (r.description) head.push(["Description", r.description]);
      const grants = r.grants.map((g) => [g.key, g.site_key ?? "", g.content_model_id ?? ""]);
      io.stdout.write(formatTable(head) + "\n\n" + formatTable(grants, ["GRANT", "SITE", "MODEL"]) + "\n");
    });

  const keys = program.command("api-keys").description("API keys (needs a user session)");
  keys
    .command("list")
    .description("List API keys")
    .action(async (_flags: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const res = await request<ApiKeyItem[]>(ctx, "GET", "api-keys", { auth: "session" });
      if (ctx.json) {
        io.stdout.write(toJson(res.data) + "\n");
        return;
      }
      const rows = res.data.map((k) => [
        k.id,
        k.name,
        k.key_type,
        k.revoked_at ? "revoked" : k.is_active ? "active" : "inactive",
        k.last_used_at ?? "never",
        k.expires_at ?? "",
      ]);
      io.stdout.write(formatTable(rows, ["ID", "NAME", "TYPE", "STATE", "LAST USED", "EXPIRES"]) + "\n");
    });
  keys
    .command("get")
    .description("Show one API key (never its secret)")
    .argument("<id>")
    .action(async (id: string, _flags: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const res = await request(ctx, "GET", `api-keys/${encodeURIComponent(id)}`, { auth: "session" });
      io.stdout.write(toJson(res.data) + "\n");
    });
  keys
    .command("create")
    .description("Create an API key; the secret is printed once, alone on stdout")
    .requiredOption("-n, --name <name>")
    .option("-t, --type <private|public>", "key type", "private")
    .option("--description <text>")
    .option("-g, --grant <spec>", "private keys: key[,site=<key>][,model=<uuid>] (repeatable)", collect, [])
    .option("--site <key>", "the site the key belongs to: a public key reads it, a private key's grants are held to it")
    .option("--expires <iso>", "expiry timestamp")
    .option("--origin <origin>", "an allowed browser origin (repeatable)", collect, [])
    .option("--rate-limit <n>", "requests per minute, 0 = unlimited", "0")
    .option("--include-drafts", "public keys: read drafts too")
    .action(
      async (
        flags: {
          name: string;
          type: string;
          description?: string;
          grant: string[];
          site?: string;
          expires?: string;
          origin: string[];
          rateLimit: string;
          includeDrafts?: boolean;
        },
        cmd: Command,
      ) => {
        const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
        if (flags.type !== "private" && flags.type !== "public") throw usageError("--type must be private or public");
        const body = {
          name: flags.name,
          description: flags.description ?? null,
          key_type: flags.type,
          is_active: true,
          expires_at: flags.expires ?? null,
          grants: flags.grant.map(parseGrant),
          ...(flags.site ? { site_key: flags.site } : {}),
          allowed_origins: flags.origin,
          rate_limit_per_minute: Number(flags.rateLimit),
          include_drafts: Boolean(flags.includeDrafts),
        };
        const res = await request<ApiKeyCreated>(ctx, "POST", "api-keys", { auth: "session", body });
        if (ctx.json) {
          io.stdout.write(toJson(res.data) + "\n");
          return;
        }
        io.stderr.write(
          `created ${flags.type} key "${flags.name}" (${res.data.id}); the secret follows and is not shown again\n`,
        );
        io.stdout.write(res.data.key + "\n");
      },
    );
  keys
    .command("delete")
    .description("Delete an API key")
    .argument("<id>")
    .option("-y, --yes", "do not ask")
    .action(async (id: string, flags: { yes?: boolean }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      await confirm(io, `Delete API key ${id}?`, Boolean(flags.yes));
      await request(ctx, "DELETE", `api-keys/${encodeURIComponent(id)}`, { auth: "session" });
      io.stdout.write(`deleted ${id}\n`);
    });
}
