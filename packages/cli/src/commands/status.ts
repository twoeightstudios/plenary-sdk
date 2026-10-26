import type { Command } from "commander";
import { describeUser } from "./auth.js";
import { PlenaryError } from "@plenary/client";
import { resolveContext, type GlobalOptions, type Io } from "../config.js";
import { credentialHeaders, request } from "../api/http.js";
import { CliError } from "../errors.js";
import { toJson } from "../output.js";

interface Health {
  status: string;
  database: string;
  version: string;
  edition: string;
  license?: string;
}

interface MeGrant {
  key: string;
  site_key?: string;
  content_model_id?: string;
  source: string;
  role_key?: string;
}

type Me =
  | { principal: "api_key"; key_id: string; key_type: string; name: string; grants: MeGrant[]; site_key?: string }
  | { principal: "user"; user_id: string; is_super_user: boolean; grants: MeGrant[] };

export function registerStatus(program: Command, io: Io): void {
  program
    .command("status")
    .description("Show the instance's health and which credential this run holds")
    .action(async (_opts: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const health = await request<Health>(ctx, "GET", "/api/v1/health", { auth: "none", allowError: true });

      let me: Me | undefined;
      let credentialError: PlenaryError | undefined;
      // A server without API-key support on /auth/me answers /auth/me with 403 for a key it
      // accepted: the key authenticated, the server just cannot describe it.
      let undescribed = false;
      const headers = await credentialHeaders(ctx, "optional");
      if (Object.keys(headers).length > 0) {
        try {
          me = (await request<Me>(ctx, "GET", "/api/v1/auth/me", { auth: "none", headers })).data;
        } catch (err) {
          if (!(err instanceof PlenaryError)) throw err;
          if (err.status === 403) undescribed = true;
          else credentialError = err;
        }
      }

      const failed = !health.ok || credentialError !== undefined;
      if (ctx.json) {
        io.stdout.write(
          toJson({
            base_url: ctx.baseUrl,
            health: health.data,
            credential: me ?? null,
            credential_error: credentialError ? { status: credentialError.status, code: credentialError.code } : null,
          }) + "\n",
        );
        if (failed) throw new CliError("", 1);
        return;
      }

      const lines = [`Instance   ${ctx.baseUrl}`];
      if (health.ok || (health.status === 503 && typeof health.data === "object")) {
        const h = health.data;
        lines.push(`Version    ${h.version} (${h.edition})`);
        lines.push(`Status     ${h.status}, database ${h.database}${h.license ? `, license ${h.license}` : ""}`);
      } else {
        lines.push(`Status     unreachable (HTTP ${health.status})`);
      }
      if (me?.principal === "api_key") {
        lines.push(`Credential ${me.key_type} API key "${me.name}" (${me.grants.length} grant${me.grants.length === 1 ? "" : "s"}${
          me.site_key ? `, site ${me.site_key}` : ", instance-wide"
        })`);
      } else if (me?.principal === "user") {
        lines.push(`Credential user session (stored login), ${describeUser(me)}`);
      } else if (credentialError) {
        lines.push(`Credential rejected: ${credentialError.code} (HTTP ${credentialError.status})`);
      } else if (undescribed) {
        lines.push("Credential API key accepted (this server predates API-key support on /auth/me and cannot describe the key)");
      } else {
        lines.push("Credential none (set PLENARY_CLI_API_KEY, pass --api-key, or run `plenary login`)");
      }
      if (ctx.configPath) lines.push(`Config     ${ctx.configPath}`);
      io.stdout.write(lines.join("\n") + "\n");
      // The report itself is the message; the exit code is the only extra signal.
      if (failed) throw new CliError("", 1);
    });
}
