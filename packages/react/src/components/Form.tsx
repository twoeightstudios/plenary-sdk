"use client";

import { useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { PlenaryError, type PublicFormField } from "@plenary/client";
import type { FormValue, ResolvedForm } from "../form.js";
import { usePlenaryClient } from "../context.js";

export interface FormProps {
  /** A resolved form value (the renderer resolves it before render). */
  form?: ResolvedForm | FormValue | null;
  showTitle?: boolean;
  submitLabel?: string;
  onSuccess?: "message" | "redirect";
  successMessage?: string;
  redirectUrl?: string;
  className?: string;
  style?: CSSProperties;
  /** True on editor-preview renders; enables the no-form placeholder. */
  editor?: boolean;
}

/** Field types the block renders no input for (v1) — a form needing them wants a custom implementation. */
const UNSUPPORTED_TYPES = new Set(["object", "list", "json"]);

/** English messages for the per-field validation codes the submit endpoint returns. */
const FIELD_ERROR_MESSAGES: Record<string, string> = {
  entry_field_required: "This field is required.",
  entry_field_required_nonempty: "This field is required.",
  entry_field_value_required: "This field is required.",
  entry_field_value_taken: "This value is already taken.",
};

/** An empty-state stand-in so a form-less Form block is visible and selectable. */
function FormPlaceholder({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <div
      data-plenary-form-placeholder=""
      className={className}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        minHeight: 120,
        border: "1px dashed #94a3b8",
        borderRadius: 4,
        background: "#f1f5f9",
        color: "#94a3b8",
        ...style,
      }}
    >
      <svg
        width="32"
        height="32"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 8h8M8 12h8M8 16h4" />
      </svg>
      <span style={{ fontSize: 13 }}>Choose a form in the Properties tab</span>
    </div>
  );
}

/** Read the submitted values off the native form, typed per field definition. */
function collectValues(fields: PublicFormField[], formEl: HTMLFormElement): Record<string, unknown> {
  const fd = new FormData(formEl);
  const data: Record<string, unknown> = {};
  for (const f of fields) {
    if (UNSUPPORTED_TYPES.has(f.type)) continue;
    switch (f.type) {
      case "boolean":
        data[f.key] = fd.get(f.key) === "on";
        break;
      case "multi_select": {
        const values = fd.getAll(f.key).map(String);
        if (values.length) data[f.key] = values;
        break;
      }
      case "tags": {
        const values = String(fd.get(f.key) ?? "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        if (values.length) data[f.key] = values;
        break;
      }
      case "number": {
        const raw = String(fd.get(f.key) ?? "").trim();
        if (raw !== "") data[f.key] = Number(raw);
        break;
      }
      default: {
        // Empty optional inputs are omitted rather than sent as "" — the
        // server format-validates present values (e.g. phone's E.164 rule).
        const raw = String(fd.get(f.key) ?? "");
        if (raw !== "") data[f.key] = raw;
      }
    }
  }
  return data;
}

interface FieldInputProps {
  field: PublicFormField;
  id: string;
}

/** The input element(s) for one field, driven by its type and `ui`/`settings`. */
function FieldInput({ field, id }: FieldInputProps) {
  const ui = field.ui ?? {};
  const validation = field.validation ?? {};
  const common = {
    id,
    name: field.key,
    required: field.required,
    className: "plenary-form__input",
    placeholder: (ui.placeholder as string) || undefined,
  };

  switch (field.type) {
    case "text":
      if (ui.control === "textarea") {
        return <textarea {...common} maxLength={validation.max_length as number | undefined} />;
      }
      return <input {...common} type="text" maxLength={validation.max_length as number | undefined} />;
    case "email":
      return <input {...common} type="email" />;
    case "url":
      return <input {...common} type="url" />;
    case "phone":
      // The server enforces E.164; the pattern lets the browser say so first.
      return (
        <input
          {...common}
          type="tel"
          pattern="\+[1-9][0-9]{1,14}"
          title="International format, e.g. +15551234567"
          placeholder={(ui.placeholder as string) || "+15551234567"}
        />
      );
    case "number":
      return (
        <input
          {...common}
          type="number"
          min={validation.min_val as number | undefined}
          max={validation.max_val as number | undefined}
          step={(validation.multiple_of as number | undefined) ?? "any"}
        />
      );
    case "date":
      return <input {...common} type="date" />;
    case "time":
      return <input {...common} type="time" />;
    case "datetime":
      return <input {...common} type="datetime-local" />;
    case "boolean":
      return <input {...common} type="checkbox" className="plenary-form__checkbox" />;
    case "select": {
      const options = ((field.settings?.options as { value: string; label: string }[]) ?? []).filter(
        (o) => o && o.value !== undefined,
      );
      if (ui.control === "radio" || ui.control === "segmented") {
        return (
          <div className="plenary-form__options" role="radiogroup">
            {options.map((o, i) => (
              <label key={o.value} className="plenary-form__option">
                <input
                  type="radio"
                  name={field.key}
                  value={o.value}
                  required={field.required && i === 0}
                />{" "}
                {o.label}
              </label>
            ))}
          </div>
        );
      }
      return (
        <select {...common}>
          {!field.required && <option value=""></option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    case "multi_select": {
      const options = (field.settings?.options as { value: string; label: string }[]) ?? [];
      return (
        <div className="plenary-form__options">
          {options.map((o) => (
            <label key={o.value} className="plenary-form__option">
              <input type="checkbox" name={field.key} value={o.value} /> {o.label}
            </label>
          ))}
        </div>
      );
    }
    case "tags":
      return <input {...common} type="text" placeholder={(ui.placeholder as string) || "One, two, three"} />;
    default:
      return null;
  }
}

/**
 * Renders a Form Manager form from its resolved definition and submits entries
 * through the provided client (see `PlenaryProvider`). On success it either
 * swaps itself for `successMessage` or navigates to `redirectUrl`.
 *
 * Editor previews render the real fields inert (a disabled fieldset), so the
 * block is selectable on the canvas without being fillable; the bridge also
 * cancels any submit while the console drives the iframe. Without a chosen
 * form it renders a placeholder in the editor and nothing on a published page.
 *
 * The hidden `website` input is the server's reserved honeypot key and the
 * `ts` token (when the definition carries one) is echoed back — both are
 * ignored by servers without anti-spam enabled. The honeypot is skipped in the
 * rare case the form itself defines a `website` field.
 */
export function Form({
  form,
  showTitle,
  submitLabel,
  onSuccess,
  successMessage,
  redirectUrl,
  className,
  style,
  editor,
}: FormProps) {
  const client = usePlenaryClient();
  const uid = useId();
  const honeypotRef = useRef<HTMLInputElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);

  const definition = form?.definition;
  if (!form?.form_key || !definition) {
    return editor ? <FormPlaceholder className={className} style={style} /> : null;
  }

  const fields = definition.fields ?? [];
  const honeypot = !fields.some((f) => f.key === "website");

  if (submitted) {
    return (
      <div className={className ? `plenary-form__success ${className}` : "plenary-form__success"} style={style} role="status">
        {successMessage || "Thanks! Your submission has been received."}
      </div>
    );
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (editor || submitting) return;
    const formEl = e.currentTarget;
    if (!client) {
      setError({ message: "This form is not connected — the page is missing a PlenaryProvider." });
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await client.submitForm(form!.form_key!, collectValues(fields, formEl), {
        ...(honeypot && honeypotRef.current ? { website: honeypotRef.current.value } : {}),
        ...(definition!.ts ? { ts: definition!.ts } : {}),
      });
      if (onSuccess === "redirect" && redirectUrl) {
        window.location.assign(redirectUrl);
      } else {
        setSubmitted(true);
      }
    } catch (err) {
      if (err instanceof PlenaryError && typeof err.vars?.field === "string") {
        setError({
          field: err.vars.field,
          message: FIELD_ERROR_MESSAGES[err.code] ?? "This value is invalid.",
        });
      } else if (err instanceof PlenaryError && err.status === 429) {
        setError({ message: "Too many submissions — please try again in a minute." });
      } else {
        setError({ message: "Something went wrong — please try again." });
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className={className ? `plenary-form ${className}` : "plenary-form"} style={style} onSubmit={handleSubmit} noValidate={false}>
      {showTitle && <h2 className="plenary-form__title">{definition.name}</h2>}
      <fieldset
        disabled={editor || submitting}
        style={{ border: 0, padding: 0, margin: 0, minInlineSize: 0 }}
      >
        {fields.map((f) => {
          const id = `${uid}-${f.key}`;
          if (UNSUPPORTED_TYPES.has(f.type)) {
            return (
              <div key={f.key} className="plenary-form__field plenary-form__field--unsupported">
                <p className="plenary-form__notice">
                  “{f.name}” uses a field type the Form block does not support.
                </p>
              </div>
            );
          }
          const isCheckbox = f.type === "boolean";
          const label = (
            <label className="plenary-form__label" htmlFor={isCheckbox ? undefined : id}>
              {isCheckbox && <FieldInput field={f} id={id} />}
              {f.name}
              {f.required ? " *" : ""}
            </label>
          );
          return (
            <div key={f.key} className="plenary-form__field">
              {label}
              {!isCheckbox && <FieldInput field={f} id={id} />}
              {typeof f.ui?.help_text === "string" && f.ui.help_text !== "" && (
                <p className="plenary-form__help">{f.ui.help_text as ReactNode}</p>
              )}
              {error?.field === f.key && (
                <p className="plenary-form__error" role="alert">
                  {error.message}
                </p>
              )}
            </div>
          );
        })}
        {honeypot && (
          <div aria-hidden="true" style={{ position: "absolute", left: "-9999px", width: 1, height: 1, overflow: "hidden" }}>
            <label>
              Leave this field blank
              <input ref={honeypotRef} type="text" name="website" tabIndex={-1} autoComplete="off" />
            </label>
          </div>
        )}
        {error && !error.field && (
          <p className="plenary-form__error" role="alert">
            {error.message}
          </p>
        )}
        <div className="plenary-form__actions">
          <button type="submit" className="plenary-form__submit">
            {submitLabel || "Submit"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
