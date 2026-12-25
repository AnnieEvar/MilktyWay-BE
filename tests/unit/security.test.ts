import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { createPasswordHasher, createTokenGateway } from "../../src/modules/auth-users/infrastructure/security.js";
import { loadConfig } from "../../src/config/env.js";
import { createOtpGateway } from "../../src/modules/auth-users/infrastructure/otp.gateway.js";

const accessSecret = "a".repeat(64);
const tokens = createTokenGateway({ accessSecret, otpSecret: "b".repeat(64), issuer: "test-api" });
describe("token and credential adapters", () => {
  it("verifies signed claims and rejects expiry, tampering, and invalid issuer/audience/algorithm", async () => {
    const now = new Date(); const context = { sessionId: randomUUID(), subjectId: randomUUID(), kind: "STAFF" as const };
    const token = await tokens.sign(context, now, 60);
    expect(await tokens.verify(token, now)).toEqual(context);
    await expect(tokens.verify(token, new Date(now.getTime() + 61_000))).rejects.toThrow();
    const parts = token.split("."); parts[1] = Buffer.from(JSON.stringify({ sub: randomUUID() })).toString("base64url");
    await expect(tokens.verify(parts.join("."), now)).rejects.toThrow();
    for (const [issuer, audience, alg] of [["wrong", "milktyway:staff", "HS256"], ["test-api", "wrong", "HS256"], ["test-api", "milktyway:staff", "HS384"]]) {
      const invalid = await new SignJWT({ sid: context.sessionId }).setSubject(context.subjectId).setProtectedHeader({ alg: alg ?? "HS256", typ: "JWT" }).setIssuer(issuer ?? "wrong").setAudience(audience ?? "wrong").setIssuedAt().setExpirationTime("1m").sign(new TextEncoder().encode(accessSecret));
      await expect(tokens.verify(invalid, now)).rejects.toThrow();
    }
  });
  it("hashes passwords with Argon2id and binds OTP digests to their challenge", async () => {
    const hasher = await createPasswordHasher(); const hash = await hasher.hash("A-real-password-123!");
    expect(hash).toMatch(/^\$argon2id\$/);
    expect(await hasher.verify(hash, "A-real-password-123!")).toBe(true);
    expect(await hasher.verify(hash, "wrong")).toBe(false);
    expect(tokens.hashOtp("one", "123456")).not.toBe(tokens.hashOtp("two", "123456"));
  });
  it("defaults to fixed OTP, validates six-digit codes, and skips delivery", async () => {
    const environment = {
      DATABASE_URL: "postgresql://localhost/test",
      ACCESS_TOKEN_SECRET: accessSecret,
      OTP_HMAC_SECRET: "b".repeat(64),
      OTP_PROVIDER: "webhook",
    };
    const config = loadConfig(environment);
    expect(config.OTP_FIXED_ENABLED).toBe(true);
    expect(config.ALLOW_OTP_RATE_LIMITER).toBe(false);
    expect(loadConfig({ ...environment, ALLOW_OTP_RATE_LIMITER: "true" }).ALLOW_OTP_RATE_LIMITER).toBe(true);
    expect(config.OTP_FIXED_CODE).toBe("123456");

    const custom = loadConfig({ ...environment, OTP_FIXED_CODE: "012345" });
    const fixedTokens = createTokenGateway({
      accessSecret,
      otpSecret: custom.OTP_HMAC_SECRET,
      issuer: custom.JWT_ISSUER,
      fixedOtpCode: custom.OTP_FIXED_CODE,
    });
    expect(fixedTokens.otpCode()).toBe("012345");
    expect(fixedTokens.otpCode()).toBe("012345");
    await expect(createOtpGateway(custom).deliver({
      challengeId: randomUUID(),
      phone: "0900000000",
      code: fixedTokens.otpCode(),
      expiresAt: new Date(),
    })).resolves.toBeUndefined();

    expect(() => loadConfig({ ...environment, OTP_FIXED_CODE: "12345" })).toThrow();
    expect(() => loadConfig({ ...environment, OTP_FIXED_CODE: "12345x" })).toThrow();
    expect(() => loadConfig({ ...environment, OTP_FIXED_ENABLED: "false" })).toThrow();
    const production = {
      ...environment,
      NODE_ENV: "production",
      COOKIE_SECURE: "true",
      CORS_ORIGINS: "https://example.test",
      OTP_WEBHOOK_URL: "https://sms.example.test",
      OTP_WEBHOOK_TOKEN: "a".repeat(16),
    };
    expect(() => loadConfig(production)).toThrow();
    expect(loadConfig({ ...production, OTP_FIXED_ENABLED: "false" }).OTP_FIXED_ENABLED).toBe(false);
    expect(() => loadConfig({ ...production, OTP_FIXED_ENABLED: "false", ALLOW_OTP_RATE_LIMITER: "true" })).toThrow();
  });
  it("delivers staff recovery by email even when customer OTP is fixed", async () => {
    const environment = {
      DATABASE_URL: "postgresql://localhost/test",
      ACCESS_TOKEN_SECRET: accessSecret,
      OTP_HMAC_SECRET: "b".repeat(64),
      OTP_FIXED_ENABLED: "true",
      OTP_PROVIDER: "webhook",
    };
    const config = loadConfig({
      ...environment,
      OTP_WEBHOOK_URL: "https://otp.example.test",
      OTP_WEBHOOK_TOKEN: "c".repeat(32),
    });
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    const input = { challengeId: randomUUID(), code: "735291", expiresAt: new Date() };
    vi.stubGlobal("fetch", fetch);
    try {
      const gateway = createOtpGateway(config);
      await gateway.deliver({ ...input, phone: "0900000000" });
      expect(fetch).not.toHaveBeenCalled();

      await gateway.deliverStaffReset?.({ ...input, email: "staff@example.test" });
      expect(fetch).toHaveBeenCalledExactlyOnceWith(config.OTP_WEBHOOK_URL, expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ ...input, email: "staff@example.test", purpose: "STAFF_PASSWORD_RESET" }),
      }));

      const unconfigured = createOtpGateway(loadConfig(environment));
      await expect(unconfigured.deliverStaffReset?.({ ...input, email: "staff@example.test" }))
        .rejects.toThrow("OTP webhook requires");
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("rejects unsafe production configuration and placeholder secrets", () => {
    const environment = { DATABASE_URL: "postgresql://localhost/test", ACCESS_TOKEN_SECRET: accessSecret, OTP_HMAC_SECRET: "b".repeat(64), OTP_PROVIDER: "development" };
    expect(() => loadConfig(environment)).not.toThrow();
    expect(() => loadConfig({ ...environment, NODE_ENV: "production" })).toThrow();
    expect(() => loadConfig({ ...environment, COOKIE_SAME_SITE: "none", COOKIE_SECURE: "false" })).toThrow();
    expect(() => loadConfig({ ...environment, CORS_ORIGINS: "*" })).toThrow();
  });
});
