/**
 * SecureVault — Field-Level Authenticated Encryption at Rest (AES-256-GCM)
 *
 * Stakeholder served: Customers (confidentiality of CNIC, income, bank details,
 *                     repayment history) & Staff (protected TOTP seeds).
 * Algorithm: AES-256-GCM (256-bit key loaded from root-only .env, fresh random
 *            96-bit / 12-byte IV per encryption, 128-bit authentication tag).
 * Format:    "v1:<iv_base64>:<tag_base64>:<ciphertext_base64>"
 *            The version prefix enables future zero-downtime key rotation.
 * Trade-off: Symmetric AEAD runs in sub-millisecond time while simultaneously
 *            detecting ciphertext tampering (rejected RSA as too slow for bulk
 *            records and AES-CBC for lacking built-in integrity).
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;

export class CryptoIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CryptoIntegrityError";
  }
}

export function getActiveKeyVersion(): string {
  return process.env.AES_KEY_VERSION?.trim() || "v1";
}

function getMasterKey(): Buffer {
  const hex = process.env.AES_MASTER_KEY?.trim();
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(
      "AES_MASTER_KEY must be set to a 64-character hex string (256-bit key)."
    );
  }
  return Buffer.from(hex, "hex");
}

/**
 * Encrypts a UTF-8 plaintext field using AES-256-GCM with a unique 12-byte IV.
 */
export function encryptField(plaintext: string): string {
  const key = getMasterKey();
  const version = getActiveKeyVersion();
  const iv = randomBytes(IV_BYTES);

  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${version}:${iv.toString("base64")}:${authTag.toString("base64")}:${ciphertext.toString("base64")}`;
}

/**
 * Decrypts and authenticates an AES-256-GCM field payload.
 * Throws CryptoIntegrityError if the version is unsupported or the GCM auth tag fails.
 */
export function decryptField(serialized: string): string {
  const parts = serialized.split(":");
  if (parts.length !== 4) {
    throw new CryptoIntegrityError("Malformed encrypted field format.");
  }

  const [version, ivB64, tagB64, ctB64] = parts;
  if (version !== "v1") {
    throw new CryptoIntegrityError(`Unsupported encryption key version: ${version}`);
  }

  const key = getMasterKey();
  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(tagB64, "base64");
  const ciphertext = Buffer.from(ctB64, "base64");

  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
    throw new CryptoIntegrityError("Invalid IV or authentication tag length.");
  }

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_BYTES,
    });
    decipher.setAuthTag(authTag);

    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return plaintext.toString("utf8");
  } catch {
    throw new CryptoIntegrityError(
      "AES-256-GCM authentication failed: ciphertext or tag was tampered with."
    );
  }
}

/**
 * Extracts the last 4 digits of a CNIC/ID string for safe masked search/display.
 */
export function extractCnicLast4(cnic: string): string {
  const digits = cnic.replace(/\D/g, "");
  if (digits.length >= 4) {
    return digits.slice(-4);
  }
  return cnic.slice(-4);
}

/**
 * Masked PII formatters used for the read-only Auditor role by default
 * (balances Confidentiality vs. Auditability).
 */
export function formatMaskedCnic(last4: string): string {
  return `****-${last4}`;
}

export function maskCurrency(): string {
  return "PKR ••••••";
}

export function maskBankAccount(): string {
  return "PK•• •••• •••• ••••";
}
