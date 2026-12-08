/**
 * SecureVault — RFC 6238 TOTP Multi-Factor Authentication
 *
 * Stakeholder served: Loan Officers, Auditors, IT Ops (stops stolen-password
 *                     account takeover without SMS SIM-swapping exposure).
 * Trade-off: Mandatory once per 8-hour staff work shift (fast workflow with
 *            strong phishing resilience); optional for mobile customers.
 */

import { authenticator } from "otplib";
import QRCode from "qrcode";

authenticator.options = {
  digits: 6,
  step: 30,
  window: 1, // Allow ±1 30s step tolerance for minor VM clock drift
};

const DEFAULT_ISSUER = "SecureVault Micro-Finance";

export async function generateTotpSetup(email: string): Promise<{
  secret: string;
  otpauthUrl: string;
  qrCodeDataUrl: string;
}> {
  const issuer = process.env.TOTP_ISSUER?.trim() || DEFAULT_ISSUER;
  const secret = authenticator.generateSecret(20);
  const otpauthUrl = authenticator.keyuri(email, issuer, secret);
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl, {
    width: 220,
    margin: 1,
    color: {
      dark: "#0f172a",
      light: "#ffffff",
    },
  });

  return { secret, otpauthUrl, qrCodeDataUrl };
}

export function verifyTotpCode(secret: string, rawCode: string): boolean {
  const normalized = rawCode.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(normalized)) {
    return false;
  }
  return authenticator.verify({ token: normalized, secret });
}

/**
 * Generates the current 6-digit TOTP token for a given Base32 secret.
 * Used exclusively by automated integration tests.
 */
export function generateTotpToken(secret: string): string {
  return authenticator.generate(secret);
}
