import type { PublicFormDefinition } from "@plenary/client";

/** The raw value a `form` prop holds in the dom: a pointer to a form by key. */
export interface FormValue {
  form_key?: string;
  /** Present when the value was already resolved (the preview inlines it). */
  definition?: PublicFormDefinition | null;
}

/**
 * The shape a component sees after resolution. `definition` is `null` when the
 * form could not be fetched (deleted, inactive, not on this site, no client).
 */
export interface ResolvedForm {
  form_key: string;
  definition: PublicFormDefinition | null;
}

/**
 * Merge a form prop value with its (optional) fetched definition into the
 * resolved shape a component sees. Pure and synchronous — the renderer calls it
 * after a batch definition fetch. A value that already carries a definition
 * (the preview inlines one) is used as-is.
 */
export function toResolvedForm(
  value: FormValue | null | undefined,
  definition?: PublicFormDefinition | null,
): ResolvedForm | null {
  if (!value || !value.form_key) return null;
  return {
    form_key: value.form_key,
    definition: value.definition !== undefined ? value.definition : (definition ?? null),
  };
}
