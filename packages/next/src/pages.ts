import type { NextApiRequest, NextApiResponse } from "next";
import {
  parseWebhookPayload,
  verifyWebhookSecret,
  PlenaryWebhookError,
} from "@plenary/client";
import { planRevalidation, type RevalidateOptions } from "./resolve.js";

/**
 * The Pages Router counterpart of `createRevalidateHandler`, built on
 * `res.revalidate`.
 *
 * ```ts
 * // pages/api/revalidate.ts
 * export default createPagesRevalidateHandler({
 *   secret: process.env.PLENARY_WEBHOOK_SECRET!,
 * });
 * ```
 *
 * Cache tags are an App Router feature; the `tags` option is ignored here.
 */
export function createPagesRevalidateHandler(
  options: RevalidateOptions,
): (req: NextApiRequest, res: NextApiResponse) => Promise<void> {
  const header = options.secretHeader ?? "x-plenary-secret";
  const query = options.secretQuery ?? "secret";

  return async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).json({ message: "Method not allowed" });
      return;
    }
    if (!options.secret) {
      res.status(500).json({ message: "Webhook secret is not configured" });
      return;
    }
    const fromHeader = req.headers[header];
    const fromQuery = req.query[query];
    const provided =
      (Array.isArray(fromHeader) ? fromHeader[0] : fromHeader) ??
      (Array.isArray(fromQuery) ? fromQuery[0] : fromQuery);
    if (!verifyWebhookSecret(provided, options.secret)) {
      res.status(401).json({ message: "Invalid webhook secret" });
      return;
    }

    let payload;
    try {
      payload = parseWebhookPayload(req.body);
    } catch (err) {
      if (err instanceof PlenaryWebhookError) {
        res.status(err.status).json({ message: err.message });
        return;
      }
      throw err;
    }

    const plan = planRevalidation(payload, options);
    if (!plan.relevant) {
      res.json({ revalidated: false, ignored: payload.event });
      return;
    }
    if (plan.test) {
      res.json({ test: true, paths: plan.paths });
      return;
    }
    await Promise.all(plan.paths.map((p) => res.revalidate(p)));
    res.json({ revalidated: true, paths: plan.paths });
  };
}
