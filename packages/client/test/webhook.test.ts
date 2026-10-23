import { describe, it, expect } from "vitest";
import {
  parseWebhookRequest,
  parseWebhookPayload,
  verifyWebhookSecret,
  isEntryWebhookPayload,
  isFormWebhookPayload,
  PlenaryWebhookError,
} from "../src/index.js";

const entryBody = {
  event: "entry.published",
  delivery_id: "d1",
  occurred_at: "2026-07-30T18:22:41Z",
  webhook: { id: "w1", name: "Revalidate" },
  model: { id: "m1", key: "blog-post" },
  entry: { id: "e1", site_key: "main", slug: "hello-world", path: "/news", status: "published" },
  actor: { type: "user", id: "u1", label: "pat@example.com" },
  changed: ["data.title", "status"],
  data: { title: "Hello world" },
};

function request(overrides: { method?: string; url?: string; headers?: Record<string, string>; body?: unknown } = {}): Request {
  return new Request(overrides.url ?? "https://site.example.com/api/revalidate", {
    method: overrides.method ?? "POST",
    headers: { "Content-Type": "application/json", ...overrides.headers },
    body: JSON.stringify(overrides.body ?? entryBody),
  });
}

describe("parseWebhookRequest", () => {
  it("accepts a POST with the secret in the default header", async () => {
    const payload = await parseWebhookRequest(
      request({ headers: { "x-plenary-secret": "s3cret" } }),
      { secret: "s3cret" },
    );
    expect(payload.event).toBe("entry.published");
    expect(isEntryWebhookPayload(payload)).toBe(true);
  });

  it("accepts the secret as a query parameter when the header is absent", async () => {
    const payload = await parseWebhookRequest(
      request({ url: "https://site.example.com/api/revalidate?secret=s3cret" }),
      { secret: "s3cret" },
    );
    expect(payload.delivery_id).toBe("d1");
  });

  it("rejects a wrong secret with 401", async () => {
    await expect(
      parseWebhookRequest(request({ headers: { "x-plenary-secret": "nope" } }), { secret: "s3cret" }),
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects with 500 when no secret is configured, even if the request sends an empty one", async () => {
    await expect(
      parseWebhookRequest(request({ headers: { "x-plenary-secret": "" } }), { secret: "" }),
    ).rejects.toMatchObject({ status: 500 });
    await expect(
      parseWebhookRequest(request({ headers: { "x-plenary-secret": "" } }), {
        secret: undefined as unknown as string,
      }),
    ).rejects.toMatchObject({ status: 500 });
  });

  it("rejects a non-POST with 405", async () => {
    const req = new Request("https://site.example.com/api/revalidate", { method: "GET" });
    await expect(parseWebhookRequest(req, { secret: "s3cret" })).rejects.toMatchObject({ status: 405 });
  });

  it("rejects a non-payload JSON body with 400", async () => {
    await expect(
      parseWebhookRequest(request({ headers: { "x-plenary-secret": "s3cret" }, body: { hello: 1 } }), {
        secret: "s3cret",
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("honors custom header and query names", async () => {
    const payload = await parseWebhookRequest(
      request({ headers: { "x-hook-token": "t" } }),
      { secret: "t", secretHeader: "x-hook-token" },
    );
    expect(payload.event).toBe("entry.published");
  });
});

describe("parseWebhookPayload", () => {
  it("types a form payload and the guards discriminate", () => {
    const payload = parseWebhookPayload({
      event: "form.submitted",
      delivery_id: "d2",
      occurred_at: "2026-07-30T18:22:41Z",
      webhook: { id: "w1" },
      form: { id: "f1", key: "contact" },
      form_entry: { id: "fe1", status: "new" },
      data: { email: "someone@example.com" },
    });
    expect(isFormWebhookPayload(payload)).toBe(true);
    expect(isEntryWebhookPayload(payload)).toBe(false);
  });

  it("throws PlenaryWebhookError(400) for junk", () => {
    for (const junk of [null, "x", 4, {}, { event: "entry.updated" }]) {
      expect(() => parseWebhookPayload(junk)).toThrowError(PlenaryWebhookError);
    }
  });
});

describe("verifyWebhookSecret", () => {
  it("matches equal strings and rejects everything else", () => {
    expect(verifyWebhookSecret("abc", "abc")).toBe(true);
    expect(verifyWebhookSecret("abd", "abc")).toBe(false);
    expect(verifyWebhookSecret("ab", "abc")).toBe(false);
    expect(verifyWebhookSecret(undefined, "abc")).toBe(false);
    expect(verifyWebhookSecret(null, "abc")).toBe(false);
  });

  it("never matches when no secret is configured", () => {
    expect(verifyWebhookSecret("", "")).toBe(false);
    expect(verifyWebhookSecret("anything", "")).toBe(false);
    expect(verifyWebhookSecret("", undefined as unknown as string)).toBe(false);
  });
});
