import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { Context, Io } from "./config.js";
import { usageError } from "./errors.js";

/** What login stores: never an access token, only the refresh token that mints one. */
export interface StoredSession {
  refresh_token: string;
  identifier?: string;
  updated_at: string;
}

type Store = Record<string, StoredSession>;

/** `$XDG_CONFIG_HOME/plenary/credentials.json`, `~/.config` by default. */
export function credentialsPath(io: Io): string {
  const base = io.env.XDG_CONFIG_HOME || path.join(io.env.HOME || homedir(), ".config");
  return path.join(base, "plenary", "credentials.json");
}

function readStore(io: Io): Store {
  const file = credentialsPath(io);
  if (!existsSync(file)) return {};
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return typeof parsed === "object" && parsed !== null ? (parsed as Store) : {};
  } catch {
    return {};
  }
}

function writeStore(io: Io, store: Store): void {
  const file = credentialsPath(io);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  // Written whole and renamed into place, so a crash mid-write never leaves
  // a half file where a refresh token used to be.
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(store, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

export function loadSession(io: Io, baseUrl: string): StoredSession | undefined {
  return readStore(io)[baseUrl];
}

export function saveSession(io: Io, baseUrl: string, session: Omit<StoredSession, "updated_at">): void {
  const store = readStore(io);
  store[baseUrl] = { ...session, updated_at: new Date().toISOString() };
  writeStore(io, store);
}

export function clearSession(io: Io, baseUrl: string): boolean {
  const store = readStore(io);
  if (!(baseUrl in store)) return false;
  delete store[baseUrl];
  writeStore(io, store);
  return true;
}

interface RefreshResponse {
  status: string;
  access_token: string;
  refresh_token: string;
}

/**
 * The access token for this run, minted from the stored refresh token. The
 * rotated refresh token is written back before the access token is used for
 * anything, because presenting the old one again would revoke the family.
 * Undefined when there is no session for this instance.
 */
export async function sessionAccessToken(ctx: Context): Promise<string | undefined> {
  if (ctx.sessionToken) return ctx.sessionToken;
  const baseUrl = ctx.baseUrl;
  if (!baseUrl) return undefined;
  const stored = loadSession(ctx.io, baseUrl);
  if (!stored) return undefined;

  const response = await ctx.io.fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: stored.refresh_token }),
  });
  const body = (await response.json().catch(() => null)) as RefreshResponse | { error?: { code?: string } } | null;
  if (!response.ok || !body || !("access_token" in body)) {
    const code = (body as { error?: { code?: string } } | null)?.error?.code ?? `http_${response.status}`;
    if (response.status === 401) {
      clearSession(ctx.io, baseUrl);
      throw usageError(`session for ${baseUrl} is no longer valid (${code}): run \`plenary login\``);
    }
    throw usageError(`could not refresh the session for ${baseUrl} (${code})`);
  }
  saveSession(ctx.io, baseUrl, { refresh_token: body.refresh_token, identifier: stored.identifier });
  ctx.sessionToken = body.access_token;
  return body.access_token;
}
