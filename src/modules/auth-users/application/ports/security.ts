import type { AuthContext, SessionKind } from "../../domain/identity.js";

export interface TokenGateway {
  sign(context: AuthContext, now: Date, ttlSeconds: number): Promise<string>;
  verify(token: string, now: Date): Promise<AuthContext>;
  randomToken(): string;
  hashToken(token: string): string;
  otpCode(): string;
  hashOtp(id: string, code: string): string;
  equal(left: string, right: string): boolean;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(hash: string, password: string): Promise<boolean>;
  dummyHash: string;
}

export interface StaffResetDelivery {
  purpose?: "STAFF_PASSWORD_RESET";
  challengeId: string;
  email: string;
  code: string;
  expiresAt: Date;
}

export interface OtpGateway {
  deliverStaffReset?(input: StaffResetDelivery): Promise<void>;
  deliver(input: {
    challengeId: string;
    phone: string;
    code: string;
    expiresAt: Date;
  }): Promise<void>;
}

export interface AuthSettings {
  accessTtlSeconds: number;
  sessionTtlSeconds: number;
  rememberSessionTtlSeconds: number;
  idleTtlSeconds: number;
  bypassOtpRateLimit?: boolean;
  /** B01: lifetime of an order-lookup session (default 900 s). */
  lookupTtlSeconds?: number;
}

export interface SessionCredentials {
  accessToken: string;
  expiresIn: number;
  /** null for a LOOKUP session: it is never refreshed and sets no cookie. */
  refreshToken: string | null;
  csrfToken: string;
  expiresAt: Date;
  kind: SessionKind;
  scope: "FULL" | "LOOKUP";
  permissions?: readonly string[];
}
