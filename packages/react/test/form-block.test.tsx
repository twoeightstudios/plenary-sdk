// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { PlenaryClient, PublicFormDefinition } from "@plenary/client";
import { PlenaryValidationError } from "@plenary/client";
import { Form, PlenaryProvider } from "../src/index.js";

afterEach(cleanup);

/** A definition exercising every form-legal field type. */
const ALL_TYPES: PublicFormDefinition = {
  key: "everything",
  name: "Everything",
  fields: [
    { key: "name", name: "Name", type: "text", required: true, validation: { max_length: 80 } },
    { key: "bio", name: "Bio", type: "text", required: false, ui: { control: "textarea" } },
    { key: "email", name: "Email", type: "email", required: true },
    { key: "site", name: "Site", type: "url", required: false },
    { key: "phone", name: "Phone", type: "phone", required: false },
    { key: "age", name: "Age", type: "number", required: false, validation: { min_val: 0 } },
    { key: "ok", name: "OK", type: "boolean", required: false },
    { key: "day", name: "Day", type: "date", required: false },
    { key: "at", name: "At", type: "time", required: false },
    { key: "when", name: "When", type: "datetime", required: false },
    {
      key: "topic",
      name: "Topic",
      type: "select",
      required: false,
      settings: { options: [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }] },
    },
    {
      key: "extras",
      name: "Extras",
      type: "multi_select",
      required: false,
      settings: { options: [{ value: "x", label: "Ex" }, { value: "y", label: "Why" }] },
    },
    { key: "tags", name: "Tags", type: "tags", required: false },
    { key: "meta", name: "Meta", type: "json", required: false },
    { key: "address", name: "Address", type: "object", required: false },
    { key: "items", name: "Items", type: "list", required: false },
  ],
};

const CONTACT: PublicFormDefinition = {
  key: "contact",
  name: "Contact",
  fields: [{ key: "email", name: "Email", type: "email", required: true }],
};

function clientStub(result: unknown = { ok: true, id: "e1" }) {
  const submitForm = vi.fn(async (..._args: unknown[]) => {
    if (result instanceof Error) throw result;
    return result;
  });
  return { client: { submitForm } as unknown as PlenaryClient, submitForm };
}

function renderForm(props: Parameters<typeof Form>[0], client?: PlenaryClient) {
  return render(
    <PlenaryProvider client={client}>
      <Form {...props} />
    </PlenaryProvider>,
  );
}

describe("Form block — rendering", () => {
  it("renders an input for every supported type and a notice for unsupported ones", () => {
    const { container } = renderForm({ form: { form_key: "everything", definition: ALL_TYPES } });
    const byName = (name: string) => container.querySelector(`[name="${name}"]`);

    expect(byName("name")).toMatchObject({ tagName: "INPUT", type: "text", required: true });
    expect(byName("bio")?.tagName).toBe("TEXTAREA");
    expect(byName("email")).toMatchObject({ type: "email" });
    expect(byName("site")).toMatchObject({ type: "url" });
    expect(byName("phone")).toMatchObject({ type: "tel" });
    expect(byName("age")).toMatchObject({ type: "number" });
    expect(byName("ok")).toMatchObject({ type: "checkbox" });
    expect(byName("day")).toMatchObject({ type: "date" });
    expect(byName("at")).toMatchObject({ type: "time" });
    expect(byName("when")).toMatchObject({ type: "datetime-local" });
    expect(byName("topic")?.tagName).toBe("SELECT");
    expect(container.querySelectorAll('[name="extras"]')).toHaveLength(2);
    expect(byName("tags")).toMatchObject({ type: "text" });

    // json/object/list render a notice, not an input.
    for (const key of ["meta", "address", "items"]) expect(byName(key)).toBeNull();
    expect(screen.getAllByText(/does not support/)).toHaveLength(3);
  });

  it("shows the form title only when showTitle is set", () => {
    renderForm({ form: { form_key: "contact", definition: CONTACT }, showTitle: true });
    expect(screen.getByRole("heading", { name: "Contact" })).toBeDefined();
    cleanup();
    renderForm({ form: { form_key: "contact", definition: CONTACT } });
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("renders the honeypot, hidden and skipped when the form defines its own website field", () => {
    const { container } = renderForm({ form: { form_key: "contact", definition: CONTACT } });
    expect(container.querySelector('input[name="website"]')).not.toBeNull();
    cleanup();
    const withWebsite: PublicFormDefinition = {
      key: "w",
      name: "W",
      fields: [{ key: "website", name: "Website", type: "url", required: false }],
    };
    const { container: c2 } = renderForm({ form: { form_key: "w", definition: withWebsite } });
    expect(c2.querySelectorAll('input[name="website"]')).toHaveLength(1);
    expect((c2.querySelector('input[name="website"]') as HTMLInputElement).type).toBe("url");
  });

  it("renders the editor placeholder without a chosen form, nothing when published", () => {
    renderForm({ editor: true });
    expect(screen.getByText(/Choose a form/)).toBeDefined();
    cleanup();
    const { container } = renderForm({});
    expect(container.innerHTML).toBe("");
  });

  it("disables the fields in editor mode", () => {
    const { container } = renderForm({
      form: { form_key: "contact", definition: CONTACT },
      editor: true,
    });
    expect((container.querySelector("fieldset") as HTMLFieldSetElement).disabled).toBe(true);
  });
});

describe("Form block — submit", () => {
  it("collects typed values and swaps to the success message", async () => {
    const { client, submitForm } = clientStub();
    const { container } = renderForm(
      {
        form: { form_key: "everything", definition: ALL_TYPES },
        successMessage: "Got it — thanks!",
      },
      client,
    );

    fireEvent.change(container.querySelector('[name="name"]')!, { target: { value: "Jane" } });
    fireEvent.change(container.querySelector('[name="email"]')!, { target: { value: "j@x.com" } });
    fireEvent.change(container.querySelector('[name="age"]')!, { target: { value: "30" } });
    fireEvent.click(container.querySelector('[name="ok"]')!);
    fireEvent.change(container.querySelector('[name="tags"]')!, { target: { value: "a, b ," } });
    fireEvent.click(container.querySelectorAll('[name="extras"]')[1]!);
    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => expect(screen.getByText("Got it — thanks!")).toBeDefined());
    expect(submitForm).toHaveBeenCalledWith(
      "everything",
      {
        name: "Jane",
        email: "j@x.com",
        age: 30,
        ok: true,
        tags: ["a", "b"],
        extras: ["y"],
      },
      { website: "" },
    );
    expect(container.querySelector("form")).toBeNull();
  });

  it("echoes the definition's ts token", async () => {
    const { client, submitForm } = clientStub();
    const { container } = renderForm(
      { form: { form_key: "contact", definition: { ...CONTACT, ts: "tok.1" } } },
      client,
    );
    fireEvent.change(container.querySelector('[name="email"]')!, { target: { value: "j@x.com" } });
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(submitForm).toHaveBeenCalled());
    expect(submitForm.mock.calls[0]![2]).toEqual({ website: "", ts: "tok.1" });
  });

  it("redirects instead of showing the message when configured", async () => {
    const assign = vi.fn();
    const original = window.location;
    Object.defineProperty(window, "location", {
      value: { ...original, assign },
      configurable: true,
      writable: true,
    });
    try {
      const { client } = clientStub();
      const { container } = renderForm(
        {
          form: { form_key: "contact", definition: CONTACT },
          onSuccess: "redirect",
          redirectUrl: "/thanks",
        },
        client,
      );
      fireEvent.change(container.querySelector('[name="email"]')!, { target: { value: "j@x.com" } });
      fireEvent.submit(container.querySelector("form")!);
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/thanks"));
      expect(container.querySelector("form")).not.toBeNull();
    } finally {
      Object.defineProperty(window, "location", { value: original, configurable: true, writable: true });
    }
  });

  it("shows a 422's message next to the named field", async () => {
    const { client } = clientStub(
      new PlenaryValidationError(422, "entry_field_required", { field: "email" }),
    );
    const { container } = renderForm({ form: { form_key: "contact", definition: CONTACT } }, client);
    fireEvent.change(container.querySelector('[name="email"]')!, { target: { value: "j@x.com" } });
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This field is required."));
    // The error renders inside the email field's wrapper.
    const field = container.querySelector('[name="email"]')!.closest(".plenary-form__field")!;
    expect(field.querySelector(".plenary-form__error")).not.toBeNull();
  });

  it("shows a generic error without a client (no PlenaryProvider)", async () => {
    const { container } = renderForm({ form: { form_key: "contact", definition: CONTACT } });
    fireEvent.change(container.querySelector('[name="email"]')!, { target: { value: "j@x.com" } });
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/PlenaryProvider/));
  });
});
