import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { usageError } from "./errors.js";

/** The streams and environment a run reads and writes — injected so tests can capture them. */
export interface Io {
  stdout: NodeJS.WritableStream;
  stderr: NodeJS.WritableStream;
  stdin: NodeJS.ReadableStream;
  env: NodeJS.ProcessEnv;
  cwd: string;
  fetch: typeof globalThis.fetch;
  /** Whether stdin is a terminal: prompts are only ever issued when it is. */
  isTTY: boolean;
}

/** The global options every command accepts (declared on the root program). */
export interface GlobalOptions {
  baseUrl?: string;
  apiKey?: string;
  site?: string;
  locale?: string;
  config?: string;
  json?: boolean;
  debug?: boolean;
}

/** The shape of `plenary.json`. Never holds a credential. */
export interface ProjectConfig {
  baseUrl?: string;
  siteKey?: string;
  locale?: string;
  metadataDir?: string;
}

/** Everything a command needs, resolved once per invocation. */
export interface Context {
  io: Io;
  baseUrl?: string;
  apiKey?: string;
  siteKey?: string;
  locale?: string;
  metadataDir: string;
  /** The directory holding plenary.json, or the cwd when there is none. */
  projectRoot: string;
  configPath?: string;
  json: boolean;
  debug: boolean;
}

export const CONFIG_FILE = "plenary.json";
export const DEFAULT_METADATA_DIR = "plenary";

/** Walks up from `from` and returns the first plenary.json found, if any. */
export function findConfigFile(from: string): string | undefined {
  let dir = path.resolve(from);
  for (;;) {
    const candidate = path.join(dir, CONFIG_FILE);
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

const CONFIG_KEYS: ReadonlyArray<keyof ProjectConfig> = ["baseUrl", "siteKey", "locale", "metadataDir"];

export function readProjectConfig(file: string): ProjectConfig {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    throw usageError(`${file}: ${(err as Error).message}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw usageError(`${file}: expected a JSON object`);
  }
  const out: ProjectConfig = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!(CONFIG_KEYS as readonly string[]).includes(key)) {
      throw usageError(`${file}: unknown key "${key}"`);
    }
    if (typeof value !== "string") {
      throw usageError(`${file}: "${key}" must be a string`);
    }
    out[key as keyof ProjectConfig] = value;
  }
  return out;
}

/**
 * Reads the PLENARY_* lines of a .env file. Deliberately minimal — `KEY=value`,
 * optional surrounding quotes, `#` comments — because a project that needs
 * more has a real env loader already.
 */
export function readDotEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return out;
  }
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?(PLENARY_[A-Z0-9_]+)=(.*)$/.exec(line);
    if (!m) continue;
    let value = (m[2] ?? "").trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[m[1] as string] = value;
  }
  return out;
}

/**
 * Resolves the run context. Precedence, highest first: flag, process
 * environment, `.env` beside plenary.json (or in the cwd), plenary.json,
 * default.
 */
export function resolveContext(opts: GlobalOptions, io: Io): Context {
  const configPath = opts.config ? path.resolve(io.cwd, opts.config) : findConfigFile(io.cwd);
  if (opts.config && !existsSync(configPath as string)) {
    throw usageError(`config file not found: ${configPath}`);
  }
  const file = configPath ? readProjectConfig(configPath) : {};
  const projectRoot = configPath ? path.dirname(configPath) : io.cwd;
  const env = { ...readDotEnv(path.join(projectRoot, ".env")), ...pick(io.env) };

  const baseUrl = opts.baseUrl ?? env.PLENARY_BASE_URL ?? file.baseUrl;
  return {
    io,
    baseUrl: baseUrl ? baseUrl.replace(/\/+$/, "") : undefined,
    apiKey: opts.apiKey ?? env.PLENARY_API_KEY,
    siteKey: opts.site ?? env.PLENARY_SITE_KEY ?? file.siteKey,
    locale: opts.locale ?? env.PLENARY_LOCALE ?? file.locale,
    metadataDir: env.PLENARY_METADATA_DIR ?? file.metadataDir ?? DEFAULT_METADATA_DIR,
    projectRoot,
    configPath,
    json: opts.json ?? false,
    debug: opts.debug ?? false,
  };
}

/** Only the PLENARY_* variables, and only those actually set. */
function pick(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith("PLENARY_") && v !== undefined && v !== "") out[k] = v;
  }
  return out;
}

export function requireBaseUrl(ctx: Context): string {
  if (!ctx.baseUrl) {
    throw usageError(
      "no base URL: pass --base-url, set PLENARY_BASE_URL, or run `plenary init`",
    );
  }
  return ctx.baseUrl;
}

export function requireApiKey(ctx: Context): string {
  if (!ctx.apiKey) {
    throw usageError("no credential: pass --api-key or set PLENARY_API_KEY");
  }
  return ctx.apiKey;
}
