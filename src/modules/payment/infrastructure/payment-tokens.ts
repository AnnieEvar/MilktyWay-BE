import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentTokens } from "../application/ports/payment.repository.js";

/** Capability tokens stay in URL fragments / headers, never request URLs or logs. */
export function createPaymentTokens(secret: string): PaymentTokens {
  const issue: PaymentTokens["issue"] = (kind, id) =>
    createHmac("sha256", secret).update(`milktyway:payment:v1:${kind}:${id}`).digest("base64url");
  return {
    issue,
    valid(kind, id, token) {
      const expected = Buffer.from(issue(kind, id));
      const actual = Buffer.from(token);
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    },
  };
}
