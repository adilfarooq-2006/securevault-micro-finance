/**
 * SecureVault — Asymmetric Digital Signatures (Ed25519) & SHA-256 Hash Chaining
 *
 * Stakeholder served: Compliance / Audit (tamper-evident loan decisions and
 *                     non-repudiable, append-only audit trail).
 * Algorithm: Ed25519 asymmetric signing + SHA-256 canonical hashing.
 * Why asymmetric: The Ed25519 private key lives exclusively in .env outside
 *                 PostgreSQL. Even if an attacker compromises the DB and alters
 *                 a loan amount or recomputes plain SHA-256 hashes, signature
 *                 verification immediately flags TAMPERING_DETECTED.
 */

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";

function decodePemEnv(varName: string): string {
  const raw = process.env[varName]?.trim();
  if (!raw) {
    throw new Error(`${varName} environment variable is required.`);
  }
  if (raw.includes("-----BEGIN")) {
    return raw.replace(/\\n/g, "\n");
  }
  return Buffer.from(raw, "base64").toString("utf8");
}

function getPrivateKey(): KeyObject {
  return createPrivateKey(decodePemEnv("ED25519_PRIVATE_KEY"));
}

function getPublicKey(): KeyObject {
  return createPublicKey(decodePemEnv("ED25519_PUBLIC_KEY"));
}

/**
 * Returns a short deterministic fingerprint of the Ed25519 public key for IT Ops
 * health diagnostics (safe to display; reveals zero secret material).
 */
export function getPublicKeyFingerprint(): string {
  const spkiDer = getPublicKey().export({ type: "spki", format: "der" });
  return createHash("sha256").update(spkiDer).digest("hex").slice(0, 16);
}

export interface LoanDecisionSignable {
  id: string;
  customerProfileId: string;
  requestedAmount: number;
  termMonths: number;
  purpose: string;
  status: string;
  decidedById: string | null;
  decidedAt: Date | string | null;
  decisionNotes: string | null;
}

/**
 * Produces a deterministic, sorted-key JSON string representing a loan decision.
 * Altering ANY financial or decision attribute in PostgreSQL changes this string
 * and invalidates both the SHA-256 hash and Ed25519 signature.
 */
export function canonicalizeLoanDecision(loan: LoanDecisionSignable): string {
  const decidedAtIso = loan.decidedAt
    ? new Date(loan.decidedAt).toISOString()
    : "";

  return JSON.stringify({
    applicationId: loan.id,
    customerProfileId: loan.customerProfileId,
    decidedAt: decidedAtIso,
    decidedById: loan.decidedById ?? "",
    decisionNotes: loan.decisionNotes ?? "",
    purpose: loan.purpose,
    requestedAmount: loan.requestedAmount,
    status: loan.status,
    termMonths: loan.termMonths,
  });
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function signDigest(hexDigest: string): string {
  const sig = cryptoSign(null, Buffer.from(hexDigest, "utf8"), getPrivateKey());
  return sig.toString("base64");
}

export function verifyDigestSignature(
  hexDigest: string,
  signatureBase64: string
): boolean {
  try {
    return cryptoVerify(
      null,
      Buffer.from(hexDigest, "utf8"),
      getPublicKey(),
      Buffer.from(signatureBase64, "base64")
    );
  } catch {
    return false;
  }
}

export function signLoanDecision(loan: LoanDecisionSignable): {
  decisionPayloadHash: string;
  decisionSignature: string;
} {
  const canonical = canonicalizeLoanDecision(loan);
  const decisionPayloadHash = sha256Hex(canonical);
  const decisionSignature = signDigest(decisionPayloadHash);
  return { decisionPayloadHash, decisionSignature };
}

export interface LoanVerificationResult {
  valid: boolean;
  reason?: "UNSIGNED" | "TAMPERING_DETECTED";
  recomputedHash: string;
  storedHash: string | null;
}

export function verifyLoanDecision(
  loan: LoanDecisionSignable & {
    decisionPayloadHash: string | null;
    decisionSignature: string | null;
  }
): LoanVerificationResult {
  const canonical = canonicalizeLoanDecision(loan);
  const recomputedHash = sha256Hex(canonical);

  if (
    loan.status === "PENDING" &&
    !loan.decisionPayloadHash &&
    !loan.decisionSignature
  ) {
    return {
      valid: true,
      reason: "UNSIGNED",
      recomputedHash,
      storedHash: loan.decisionPayloadHash,
    };
  }

  if (!loan.decisionPayloadHash || !loan.decisionSignature) {
    return {
      valid: false,
      reason: "TAMPERING_DETECTED",
      recomputedHash,
      storedHash: loan.decisionPayloadHash,
    };
  }

  const hashMatches = recomputedHash === loan.decisionPayloadHash;
  const signatureValid = verifyDigestSignature(
    recomputedHash,
    loan.decisionSignature
  );

  if (!hashMatches || !signatureValid) {
    return {
      valid: false,
      reason: "TAMPERING_DETECTED",
      recomputedHash,
      storedHash: loan.decisionPayloadHash,
    };
  }

  return {
    valid: true,
    recomputedHash,
    storedHash: loan.decisionPayloadHash,
  };
}

export interface AuditHashInput {
  prevLogHash: string;
  actorId: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  metadataJson: string;
  timestampIso: string;
}

/**
 * Computes the SHA-256 hash linking an audit row to its predecessor.
 */
export function computeAuditLogHash(input: AuditHashInput): string {
  const canonical = JSON.stringify([
    input.prevLogHash,
    input.actorId ?? "SYSTEM",
    input.actorRole,
    input.action,
    input.targetType,
    input.targetId,
    input.metadataJson,
    input.timestampIso,
  ]);
  return sha256Hex(canonical);
}
