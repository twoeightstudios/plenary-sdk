import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** One file of a metadata tree, `path` relative to the tree's root. */
export interface YamlFile {
  path: string;
  content: string;
}

/** The directories the server reads and writes. */
export const MANAGED_DIRS = ["models", "forms", "roles", "sites"] as const;
export type Kind = (typeof MANAGED_DIRS)[number];

/** `--only models,roles` → the kinds it names; empty or "all" → every kind. */
export function parseKinds(spec: string | undefined): Kind[] {
  if (!spec || spec === "all") return [...MANAGED_DIRS];
  const out: Kind[] = [];
  for (const raw of spec.split(",")) {
    const k = raw.trim() as Kind;
    if (!MANAGED_DIRS.includes(k)) throw new Error(`unknown kind "${k}" (want ${MANAGED_DIRS.join(", ")} or all)`);
    if (!out.includes(k)) out.push(k);
  }
  return out;
}

/** Only the files under the named kinds' directories. */
export function filterKinds(files: YamlFile[], kinds: Kind[]): YamlFile[] {
  return files.filter((f) => kinds.includes(f.path.split("/")[0] as Kind));
}

/** Every `models/*.yaml` and `forms/*.yaml` directly under `root`, sorted by path. */
export function readTree(root: string): YamlFile[] {
  const out: YamlFile[] = [];
  for (const rel of managedFiles(root)) {
    out.push({ path: rel, content: readFileSync(path.join(root, rel), "utf8") });
  }
  return out;
}

export interface WriteResult {
  written: string[];
  /** Managed files already on disk that the server did not send — reported, never deleted. */
  stale: string[];
}

/**
 * Writes the server's files into `root`, creating directories as needed.
 * Stale files are only looked for under `kinds`, since a pull of models
 * alone says nothing about the roles on disk.
 */
export function writeTree(root: string, files: YamlFile[], kinds: Kind[] = [...MANAGED_DIRS]): WriteResult {
  const before = new Set(managedFiles(root).filter((p) => kinds.includes(p.split("/")[0] as Kind)));
  const written: string[] = [];
  for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    if (!isTreePath(f.path)) continue;
    const abs = path.join(root, f.path);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, f.content);
    written.push(f.path);
    before.delete(f.path);
  }
  return { written, stale: [...before].sort() };
}

/** `models/x.yaml` or `forms/x.yaml`, directly under the root; nothing else. */
export function isTreePath(p: string): boolean {
  const parts = p.split("/");
  return (
    parts.length === 2 &&
    (MANAGED_DIRS as readonly string[]).includes(parts[0] as string) &&
    (parts[1] as string).endsWith(".yaml")
  );
}

function managedFiles(root: string): string[] {
  const out: string[] = [];
  for (const dir of MANAGED_DIRS) {
    const abs = path.join(root, dir);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs).sort()) {
      if (name.endsWith(".yaml")) out.push(`${dir}/${name}`);
    }
  }
  return out.sort();
}
