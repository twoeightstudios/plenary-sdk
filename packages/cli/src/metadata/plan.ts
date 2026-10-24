/** One row of the server's import plan. */
export interface ImportChange {
  key: string;
  kind: string;
  action: "create" | "update" | "noop" | "delete" | "skip";
  detail?: {
    fields_added: string[];
    fields_removed: string[];
    fields_changed: string[];
    attributes_changed: boolean;
    transformers_changed: boolean;
  };
}

export interface ImportResult {
  applied: boolean;
  changes: ImportChange[];
  /** The site the plan was made for; absent on a whole-instance import. */
  site_key?: string;
}

/**
 * The plan as lines: one per create/update (noops too with `verbose`), then a
 * summary. `applied` picks the tense of the summary.
 */
export function formatPlan(result: ImportResult, verbose = false): string {
  const lines: string[] = [];
  const n = { create: 0, update: 0, delete: 0, skip: 0, noop: 0 };
  // Deletes first: they are what a person scanning a --prune plan must see.
  const ordered = [...result.changes].sort((a, b) => Number(b.action === "delete") - Number(a.action === "delete"));
  for (const c of ordered) {
    n[c.action]++;
    if (c.action === "noop" && !verbose) continue;
    const label = c.action === "noop" ? "unchanged" : c.action === "skip" ? "skipped" : c.action;
    const note = c.action === "skip" ? "  (system-owned)" : detail(c);
    lines.push(`${label.padEnd(9)} ${c.kind.padEnd(10)} ${c.key}${note}`);
  }
  const parts = [`${n.create} to create`, `${n.update} to update`];
  if (n.delete) parts.push(`${n.delete} to delete`);
  if (n.skip) parts.push(`${n.skip} skipped`);
  parts.push(`${n.noop} unchanged`);
  if (n.create + n.update + n.delete === 0) {
    lines.push(`No changes: ${n.noop} unchanged${n.skip ? `, ${n.skip} skipped` : ""}.`);
  } else {
    lines.push(`${result.applied ? "Applied" : "Plan"}: ${parts.join(", ")}.`);
  }
  return lines.join("\n");
}

function detail(c: ImportChange): string {
  const d = c.detail;
  if (!d) return "";
  const parts: string[] = [];
  if (d.fields_added.length) parts.push(`+${d.fields_added.join(",")}`);
  if (d.fields_changed.length) parts.push(`~${d.fields_changed.join(",")}`);
  if (d.fields_removed.length) parts.push(`-${d.fields_removed.join(",")}`);
  if (d.attributes_changed) parts.push("settings");
  if (d.transformers_changed) parts.push("transformers");
  return parts.length ? `  (${parts.join(" ")})` : "";
}
