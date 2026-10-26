import type { Command } from "commander";
import { resolveContext, requireBaseUrl, type Context, type GlobalOptions, type Io } from "../config.js";
import { credentialHeaders, request } from "../api/http.js";
import { usageError } from "../errors.js";
import { readLine, readSecret } from "../input.js";
import { toJson } from "../output.js";
import { clearSession, credentialsPath, loadSession, saveSession } from "../session.js";

type LoginResponse =
  | { status: "success"; access_token: string; refresh_token: string }
  | { status: "otp_sent" | "otp_required"; challenge_id: string; otp_methods: Record<string, string> };

interface Tokens {
  access_token: string;
  refresh_token: string;
}

interface MeUser {
  principal: "user";
  is_super_user: boolean;
  grants: { site_key?: string; role_key?: string }[];
}

/** "super user", or the site roles a session's grants come from. */
export function describeUser(me: MeUser): string {
  if (me.is_super_user) return "super user";
  const roles = new Set<string>();
  for (const g of me.grants) if (g.role_key && g.site_key) roles.add(`${g.role_key} on ${g.site_key}`);
  return roles.size ? [...roles].join(", ") : "no site roles";
}

/** The password, then OTP, then tokens conversation, prompting only where needed. */
async function login(ctx: Context, identifier: string, password: string, otpMethod?: string): Promise<Tokens> {
  const io = ctx.io;
  const first = await request<LoginResponse>(ctx, "POST", "auth/login", {
    auth: "none",
    body: { identifier, password },
  });
  const res = first.data;
  if (res.status === "success") return res;

  const challengeId = res.challenge_id;
  const methods = Object.keys(res.otp_methods);
  if (res.status === "otp_required") {
    let method = otpMethod ?? (methods.length === 1 ? methods[0] : undefined);
    if (!method) {
      if (!io.isTTY) throw usageError(`2FA needs a delivery method: pass --otp-method ${methods.join("|")}`);
      const shown = methods.map((m) => `${m} (${res.otp_methods[m]})`).join(", ");
      method = await readLine(io, `Send the code by ${shown}? [${methods[0]}] `);
      if (method === "") method = methods[0];
    }
    if (!methods.includes(method as string)) throw usageError(`--otp-method must be one of ${methods.join(", ")}`);
    await request(ctx, "POST", "auth/login/otp/send", {
      auth: "none",
      body: { challenge_id: challengeId, otp_method: method },
    });
    io.stderr.write(`code sent by ${method}\n`);
  } else {
    io.stderr.write(`code sent to ${Object.values(res.otp_methods).join(", ")}\n`);
  }

  if (!io.isTTY) throw usageError("2FA needs a terminal to enter the code");
  const code = await readLine(io, "Code: ");
  const verified = await request<Tokens & { status: string }>(ctx, "POST", "auth/login/otp/verify", {
    auth: "none",
    body: { challenge_id: challengeId, otp_code: code },
  });
  return verified.data;
}

export function registerAuth(program: Command, io: Io): void {
  program
    .command("login")
    .description("Sign in as a user and keep the session for admin commands")
    .option("-u, --identifier <email-or-username>", "or PLENARY_USERNAME")
    .option("--otp-method <email|sms>", "how to receive a 2FA code when more than one way is offered")
    .addHelpText(
      "after",
      `
The password is prompted for (never a flag); PLENARY_PASSWORD supplies it
without a terminal. Only the refresh token is stored, in
$XDG_CONFIG_HOME/plenary/credentials.json, keyed by instance.`,
    )
    .action(async (flags: { identifier?: string; otpMethod?: string }, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const baseUrl = requireBaseUrl(ctx);
      let identifier = flags.identifier ?? io.env.PLENARY_USERNAME;
      if (!identifier) {
        if (!io.isTTY) throw usageError("no identifier: pass --identifier or set PLENARY_USERNAME");
        identifier = await readLine(io, "Email or username: ");
      }
      let password = io.env.PLENARY_PASSWORD;
      if (!password) {
        if (!io.isTTY) throw usageError("no password: set PLENARY_PASSWORD or run on a terminal");
        password = await readSecret(io, "Password: ");
      }
      const tokens = await login(ctx, identifier, password, flags.otpMethod);
      saveSession(io, baseUrl, { refresh_token: tokens.refresh_token, identifier });
      ctx.sessionToken = tokens.access_token;

      const me = await request<MeUser>(ctx, "GET", "auth/me", { auth: "session" });
      if (ctx.json) {
        io.stdout.write(
          toJson({ base_url: baseUrl, identifier, is_super_user: me.data.is_super_user, credentials: credentialsPath(io) }) + "\n",
        );
        return;
      }
      io.stdout.write(`logged in to ${baseUrl} as ${identifier} (${describeUser(me.data)})\n`);
    });

  program
    .command("logout")
    .description("Revoke the stored session for this instance")
    .action(async (_flags: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const baseUrl = requireBaseUrl(ctx);
      const stored = loadSession(io, baseUrl);
      if (!stored) {
        io.stdout.write(`no session for ${baseUrl}\n`);
        return;
      }
      // Logout is idempotent server-side; a failure there must not keep a
      // token on disk the person asked to be rid of.
      try {
        await request(ctx, "POST", "auth/logout", { auth: "none", body: { refresh_token: stored.refresh_token } });
      } finally {
        clearSession(io, baseUrl);
      }
      io.stdout.write(`logged out of ${baseUrl}\n`);
    });

  program
    .command("whoami")
    .description("Show the credentials this run would use")
    .action(async (_flags: unknown, cmd: Command) => {
      const ctx = resolveContext(cmd.optsWithGlobals<GlobalOptions>(), io);
      const baseUrl = requireBaseUrl(ctx);
      const stored = loadSession(io, baseUrl);
      const out: Record<string, unknown> = { base_url: baseUrl, api_key: null, session: null };
      const lines: string[] = [];
      if (ctx.apiKey) {
        const me = await request<{ key_type?: string; name?: string; grants?: unknown[] }>(ctx, "GET", "auth/me", {
          auth: "none",
          headers: { "X-API-KEY": ctx.apiKey },
          allowError: true,
        });
        out.api_key = me.ok ? me.data : { error: (me.data as { error?: unknown } | null)?.error ?? me.status };
        if (me.ok && me.data.key_type) {
          lines.push(
            `API key   ${me.data.key_type} "${me.data.name}" (${me.data.grants?.length ?? 0} grants), used for content commands`,
          );
        } else if (me.status === 403) {
          lines.push("API key   accepted (this server cannot describe keys), used for content commands");
        } else {
          lines.push(`API key   rejected (HTTP ${me.status})`);
        }
      }
      if (stored) {
        const headers = await credentialHeaders(ctx, "session");
        const me = await request<MeUser>(ctx, "GET", "auth/me", { auth: "none", headers });
        out.session = { identifier: stored.identifier ?? null, is_super_user: me.data.is_super_user };
        lines.push(
          `Session   ${stored.identifier ?? "user"} (${describeUser(me.data)}), used for admin commands${
            ctx.apiKey ? "" : " and content"
          }`,
        );
      }
      if (lines.length === 0) lines.push("no credentials: set PLENARY_CLI_API_KEY or run `plenary login`");
      io.stdout.write((ctx.json ? toJson(out) : lines.join("\n")) + "\n");
    });
}
