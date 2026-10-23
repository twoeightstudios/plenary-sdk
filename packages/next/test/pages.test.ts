import { describe, it, expect, vi } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";
import { createPagesRevalidateHandler } from "../src/pages.js";

function fakeReq(overrides: Partial<NextApiRequest> = {}): NextApiRequest {
  return {
    method: "POST",
    headers: { "x-plenary-secret": "s3cret" },
    query: {},
    body: {
      event: "entry.published",
      delivery_id: "d1",
      occurred_at: "2026-07-30T18:22:41Z",
      webhook: { id: "w1" },
      model: { id: "m1", key: "blog-post" },
      entry: { id: "e1", slug: "hello-world", path: "/news" },
      actor: { type: "user", label: "pat@example.com" },
      changed: ["data.title"],
    },
    ...overrides,
  } as NextApiRequest;
}

function fakeRes() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
    },
    revalidate: vi.fn().mockResolvedValue(undefined),
  };
  return res as unknown as NextApiResponse & typeof res;
}

describe("createPagesRevalidateHandler", () => {
  it("revalidates through res.revalidate", async () => {
    const handler = createPagesRevalidateHandler({ secret: "s3cret" });
    const res = fakeRes();
    await handler(fakeReq(), res);
    expect(res.revalidate).toHaveBeenCalledWith("/news/hello-world");
    expect(res.body).toMatchObject({ revalidated: true, paths: ["/news/hello-world"] });
  });

  it("reads the secret from the query when the header is absent", async () => {
    const handler = createPagesRevalidateHandler({ secret: "s3cret" });
    const res = fakeRes();
    await handler(fakeReq({ headers: {}, query: { secret: "s3cret" } }), res);
    expect(res.statusCode).toBe(200);
    expect(res.revalidate).toHaveBeenCalled();
  });

  it("answers 401 to a bad secret and 405 to a GET", async () => {
    const handler = createPagesRevalidateHandler({ secret: "s3cret" });
    const unauthorized = fakeRes();
    await handler(fakeReq({ headers: { "x-plenary-secret": "wrong" } }), unauthorized);
    expect(unauthorized.statusCode).toBe(401);

    const wrongMethod = fakeRes();
    await handler(fakeReq({ method: "GET" }), wrongMethod);
    expect(wrongMethod.statusCode).toBe(405);
  });

  it("answers 500 and revalidates nothing when no secret is configured", async () => {
    const handler = createPagesRevalidateHandler({ secret: "" });
    const res = fakeRes();
    await handler(fakeReq({ headers: { "x-plenary-secret": "" } }), res);
    expect(res.statusCode).toBe(500);
    expect(res.revalidate).not.toHaveBeenCalled();
  });
});
