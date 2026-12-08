/**
 * SecureVault — Password Hashing & Verification (Argon2id)
 *
 * Stakeholder served: Customers & Staff (account takeover protection).
 * Algorithm: Argon2id (memoryCost = 64 MiB, timeCost = 3, parallelism = 1,
 *            16-byte random salt, 32-byte digest).
 * Trade-off: Adds ~200-350 ms per login on modest VM hardware (imperceptible for
 *            500 users) while making offline GPU brute-force attacks prohibitively
 *            expensive. Rejected SHA-256 (too fast) and bcrypt (72-byte limit).
 */

import argon2 from "argon2";

const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 65536, // 64 MiB (OWASP Password Storage recommendation)
  timeCost: 3,
  parallelism: 1,
  hashLength: 32,
};

export async function hashPassword(plaintext: string): Promise<string> {
  return argon2.hash(plaintext, ARGON2_OPTIONS);
}

export async function verifyPassword(
  storedHash: string,
  candidate: string
): Promise<boolean> {
  try {
    return await argon2.verify(storedHash, candidate);
  } catch {
    return false;
  }
}
