import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Config } from "../../../config/env.js";
import type { OtpGateway, StaffResetDelivery } from "../application/ports/security.js";
import { createStaffSmtpDelivery } from "./staff-otp-smtp.js";

export function createOtpGateway(config: Config): OtpGateway {
  async function send(input: Parameters<OtpGateway["deliver"]>[0] | StaffResetDelivery) {
    if (config.OTP_PROVIDER === "development") {
      if (config.NODE_ENV === "production")
        throw new Error("Development OTP delivery is disabled.");
      const directory = path.resolve(config.OTP_MAILBOX_DIR);
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, `${input.challengeId}.json`), JSON.stringify(input), {
        mode: 0o600,
      });
      return;
    }
    if (!config.OTP_WEBHOOK_URL.startsWith("https://") || config.OTP_WEBHOOK_TOKEN.length < 16)
      throw new Error("OTP webhook requires a trusted HTTPS URL and an authorization token.");
    const response = await fetch(config.OTP_WEBHOOK_URL, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.OTP_WEBHOOK_TOKEN}`,
      },
      body: JSON.stringify(input),
    });
    if (!response.ok) throw new Error("OTP gateway rejected delivery.");
    await response.body?.cancel();
  }
  const deliverStaffReset = config.staffSmtp
    ? createStaffSmtpDelivery(config.staffSmtp)
    : undefined;
  return {
    async deliver(input) {
      if (!config.OTP_FIXED_ENABLED) await send(input);
    },
    deliverStaffReset:
      deliverStaffReset ?? ((input) => send({ ...input, purpose: "STAFF_PASSWORD_RESET" })),
  };
}
