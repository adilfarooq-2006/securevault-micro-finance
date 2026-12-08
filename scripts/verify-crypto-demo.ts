/**
 * SecureVault — Standalone End-to-End Cryptographic Verification Demo
 *
 * Demonstrates Tasks 1, 2 (at rest), and 3 end-to-end without requiring a live server:
 *   1. CSPRNG key generation (AES-256, HMAC-SHA256, Ed25519 keypair)
 *   2. Argon2id password hashing & verification (+ wrong password rejection)
 *   3. AES-256-GCM field encryption & decryption (+ ciphertext tamper rejection)
 *   4. Ed25519 digital signature on loan decision (+ 50,000 -> 500,000 tamper detection)
 *   5. SHA-256 + Ed25519 audit log hash chain (+ mid-chain edit detection)
 *   6. HMAC-SHA256 session cookie signing (+ 1-character tamper rejection)
 *
 * Run via: npm run crypto:demo
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { generateKeyBundle } from "./generate-keys";
import { hashPassword, verifyPassword } from "../lib/password";
import {
  CryptoIntegrityError,
  decryptField,
  encryptField,
} from "../lib/crypto";
import {
  computeAuditLogHash,
  signDigest,
  signLoanDecision,
  verifyDigestSignature,
  verifyLoanDecision,
} from "../lib/integrity";
import { signSessionToken, verifySignedCookieValue } from "../lib/session";

async function main() {
  console.log("\n=== SecureVault End-to-End Cryptography Verification ===\n");

  // 1. Ephemeral Key Generation (isolated from production .env)
  const keys = generateKeyBundle();
  process.env.AES_KEY_VERSION = "v1";
  process.env.AES_MASTER_KEY = keys.aesMasterKey;
  process.env.SESSION_HMAC_SECRET = keys.sessionHmacSecret;
  process.env.ED25519_PRIVATE_KEY = keys.ed25519PrivateKeyB64;
  process.env.ED25519_PUBLIC_KEY = keys.ed25519PublicKeyB64;
  console.log("[1/6] CSPRNG Key Generation: PASS");
  console.log(`      AES-256 key (prefix):     ${keys.aesMasterKey.slice(0, 16)}...`);
  console.log(`      HMAC-SHA256 key (prefix): ${keys.sessionHmacSecret.slice(0, 16)}...`);
  console.log(`      Ed25519 keypair:          generated (PKCS8 + SPKI PEM)`);

  // 2. Argon2id Password Hashing
  const t0 = performance.now();
  const pwHash = await hashPassword("SecureOfficer!2026");
  const elapsedMs = Math.round(performance.now() - t0);
  assert.ok(pwHash.startsWith("$argon2id$"), "Expected Argon2id PHC string");
  assert.equal(await verifyPassword(pwHash, "SecureOfficer!2026"), true);
  assert.equal(await verifyPassword(pwHash, "WrongPassword!2026"), false);
  console.log(`[2/6] Argon2id Password Hashing: PASS (${elapsedMs} ms, m=64MiB, t=3, p=1)`);

  // 3. AES-256-GCM PII Encryption & Tamper Rejection
  const sampleCnic = "35202-4819201-4";
  const ct1 = encryptField(sampleCnic);
  const ct2 = encryptField(sampleCnic);
  assert.notEqual(ct1, ct2, "Fresh 12-byte IV must yield unique ciphertexts");
  assert.equal(decryptField(ct1), sampleCnic);
  assert.equal(decryptField(ct2), sampleCnic);

  // Flip a character inside the ciphertext segment
  const parts = ct1.split(":");
  const flippedChar = parts[3].startsWith("A") ? "B" : "A";
  const tamperedCt = `${parts[0]}:${parts[1]}:${parts[2]}:${flippedChar}${parts[3].slice(1)}`;
  let gcmRejected = false;
  try {
    decryptField(tamperedCt);
  } catch (err) {
    gcmRejected = err instanceof CryptoIntegrityError;
  }
  assert.equal(gcmRejected, true, "Tampered GCM ciphertext must fail auth tag check");
  console.log("[3/6] AES-256-GCM Field Encryption & Tamper Detection: PASS");
  console.log(`      Serialized ciphertext:    ${ct1}`);

  // 4. Ed25519 Loan Decision Signing & Tamper Detection
  const decidedLoan = {
    id: "loan-demo-001",
    customerProfileId: "prof-demo-001",
    requestedAmount: 50000,
    termMonths: 12,
    purpose: "Solar sewing unit expansion",
    status: "APPROVED",
    decidedById: "officer-demo-001",
    decidedAt: new Date("2026-12-08T05:00:00.000Z"),
    decisionNotes: "Verified steady monthly income",
  };
  const sig = signLoanDecision(decidedLoan);
  const validCheck = verifyLoanDecision({ ...decidedLoan, ...sig });
  assert.equal(validCheck.valid, true);

  // Simulate SQL attacker altering amount from 50,000 -> 500,000
  const tamperedCheck = verifyLoanDecision({
    ...decidedLoan,
    requestedAmount: 500000,
    ...sig,
  });
  assert.equal(tamperedCheck.valid, false);
  assert.equal(tamperedCheck.reason, "TAMPERING_DETECTED");
  console.log("[4/6] Ed25519 Loan Decision Signature & SQL Tamper Detection: PASS");
  console.log(`      Payload SHA-256 (prefix): ${sig.decisionPayloadHash.slice(0, 24)}...`);

  // 5. SHA-256 + Ed25519 Audit Log Hash Chain
  const row1Hash = computeAuditLogHash({
    prevLogHash: "GENESIS",
    actorId: "officer-demo-001",
    actorRole: "LOAN_OFFICER",
    action: "LOAN_APPROVED",
    targetType: "LoanApplication",
    targetId: "loan-demo-001",
    metadataJson: JSON.stringify({ requestedAmount: 50000 }),
    timestampIso: "2026-12-08T05:00:00.000Z",
  });
  const row1Sig = signDigest(row1Hash);
  assert.equal(verifyDigestSignature(row1Hash, row1Sig), true);

  const row2Hash = computeAuditLogHash({
    prevLogHash: row1Hash,
    actorId: "auditor-demo-001",
    actorRole: "AUDITOR",
    action: "RECORD_VIEWED",
    targetType: "CustomerProfile",
    targetId: "prof-demo-001",
    metadataJson: JSON.stringify({ masked: true }),
    timestampIso: "2026-12-08T05:05:00.000Z",
  });
  const row2Sig = signDigest(row2Hash);
  assert.equal(verifyDigestSignature(row2Hash, row2Sig), true);

  // Tamper row 1 metadata and verify chain breaks
  const tamperedRow1Hash = computeAuditLogHash({
    prevLogHash: "GENESIS",
    actorId: "officer-demo-001",
    actorRole: "LOAN_OFFICER",
    action: "LOAN_APPROVED",
    targetType: "LoanApplication",
    targetId: "loan-demo-001",
    metadataJson: JSON.stringify({ requestedAmount: 500000 }),
    timestampIso: "2026-12-08T05:00:00.000Z",
  });
  assert.notEqual(tamperedRow1Hash, row1Hash);
  assert.equal(verifyDigestSignature(tamperedRow1Hash, row1Sig), false);
  console.log("[5/6] SHA-256 + Ed25519 Audit Hash Chain & Tamper Detection: PASS");

  // 6. HMAC-SHA256 Session Cookie Integrity
  const rawToken = randomBytes(32).toString("hex");
  const signedCookie = signSessionToken(rawToken);
  const okCookie = verifySignedCookieValue(signedCookie);
  assert.equal(okCookie.valid, true);

  const lastChar = signedCookie.at(-1) === "a" ? "b" : "a";
  const modifiedCookie = signedCookie.slice(0, -1) + lastChar;
  const badCookie = verifySignedCookieValue(modifiedCookie);
  assert.equal(badCookie.valid, false);
  console.log("[6/6] HMAC-SHA256 Session Cookie & 1-Char Tamper Detection: PASS");

  console.log("\nAll 6 cryptographic controls verified successfully.\n");
}

main().catch((err) => {
  console.error("Crypto demo verification FAILED:", err);
  process.exit(1);
});
