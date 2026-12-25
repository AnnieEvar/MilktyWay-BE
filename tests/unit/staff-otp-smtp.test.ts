import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config/env.js";
import { createOtpGateway } from "../../src/modules/auth-users/infrastructure/otp.gateway.js";

const { createTransport, sendMail } = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
}));
vi.mock("nodemailer", () => ({ default: { createTransport } }));

const environment = {
  DATABASE_URL: "postgresql://localhost/test",
  ACCESS_TOKEN_SECRET: "a".repeat(64),
  OTP_HMAC_SECRET: "b".repeat(64),
  OTP_FIXED_ENABLED: "true",
};
const smtp = {
  SMTP_HOST: "smtp.gmail.com:587",
  SMTP_USERNAME: "sender@example.test",
  SMTP_PASSWORD: "aaaa bbbb cccc dddd",
};

describe("staff recovery SMTP", () => {
  beforeEach(() => {
    createTransport.mockReset().mockReturnValue({ sendMail });
    sendMail.mockReset().mockResolvedValue({});
  });

  it("sends staff OTP via STARTTLS while leaving fixed customer OTP delivery disabled", async () => {
    const gateway = createOtpGateway(loadConfig({ ...environment, ...smtp }));
    const data = {
      challengeId: "example-challenge",
      code: "682419",
      expiresAt: new Date("2026-12-25T04:00:00Z"),
    };
    await gateway.deliver({ ...data, phone: "0900000000" });
    expect(sendMail).not.toHaveBeenCalled();

    await gateway.deliverStaffReset?.({ ...data, email: "staff@example.test" });
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "smtp.gmail.com",
        port: 587,
        secure: false,
        requireTLS: true,
        auth: { user: "sender@example.test", pass: "aaaabbbbccccdddd" },
      }),
    );
    expect(sendMail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        from: { name: "MilktyWay", address: "sender@example.test" },
        to: { name: "", address: "staff@example.test" },
        text: expect.stringContaining(data.code),
      }),
    );
  });

  it("uses implicit TLS on port 465 and keeps generic SMTP passwords intact", () => {
    createOtpGateway(loadConfig({ ...environment, ...smtp, SMTP_HOST: "smtp.example.test:465" }));
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "smtp.example.test",
        port: 465,
        secure: true,
        requireTLS: false,
        auth: { user: "sender@example.test", pass: smtp.SMTP_PASSWORD },
      }),
    );
  });

  it("requires a complete SMTP configuration and preserves the fallback when it is absent", () => {
    createOtpGateway(loadConfig(environment));
    expect(createTransport).not.toHaveBeenCalled();
    expect(() => loadConfig({ ...environment, SMTP_HOST: smtp.SMTP_HOST })).toThrow(/together/);
    expect(() =>
      loadConfig({ ...environment, ...smtp, SMTP_HOST: "smtp://example.test:587" }),
    ).toThrow(/SMTP_HOST/);
    expect(() =>
      loadConfig({ ...environment, ...smtp, SMTP_HOST: "smtp.example.test:65536" }),
    ).toThrow(/SMTP_HOST/);
  });
});
