/** One row of the server's import plan. */
export interface ImportChange {
  key: string;
  kind: string;
  action: "create" | "update" | "noop";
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
}

/**
 * The plan as lines: one per create/update (noops too with `verbose`), then a
 * summary. `applied` picks the tense of the summary.
 */
export function formatPlan(result: ImportResult, verbose = false): string {
  const lines: string[] = [];
  let creates = 0;
  let updates = 0;
  let noops = 0;
  for (const c of result.changes) {
    if (c.action === "create") creates++;
    else if (c.action === "update") updates++;
    else noops++;
    if (c.action === "noop" && !verbose) continue;
    const label = c.action === "noop" ? "unchanged" : c.action;
    lines.push(`${label.padEnd(9)} ${c.kind.padEnd(10)} ${c.key}${detail(c)}`);
  }
  const counts = `${creates} to create, ${updates} to update, ${noops} unchanged`;
  if (creates + updates === 0) lines.push(`No changes: ${noops} unchanged.`);
  else lines.push(result.applied ? `Applied: ${counts}.` : `Plan: ${counts}.`);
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
