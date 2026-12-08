/**
 * SecureVault — Append-Only Hash-Chained & Ed25519-Signed Audit Logger
 *
 * Stakeholder served: Compliance / Audit & IT Operations.
 * Mechanism:
 *   1. Uses a PostgreSQL transaction-level advisory lock (`pg_advisory_xact_lock`)
 *      so concurrent API requests never fork the SHA-256 hash chain.
 *   2. Links each row's `prevLogHash` to the previous row's `currentLogHash`
 *      ("GENESIS" for row 1).
 *   3. Signs `currentLogHash` with Ed25519 so direct database tampering or row
 *      deletion is immediately flagged by `verifyAuditChain()`.
 */

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  computeAuditLogHash,
  getPublicKeyFingerprint,
  signDigest,
  verifyDigestSignature,
} from "@/lib/integrity";

const AUDIT_CHAIN_LOCK_KEY = 90210;

export interface AuditEventInput {
  actorId?: string | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown>;
}

async function writeAuditRow(
  tx: Prisma.TransactionClient,
  input: AuditEventInput
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${AUDIT_CHAIN_LOCK_KEY})`;

  const latest = await tx.auditLog.findFirst({
    orderBy: { id: "desc" },
    select: { currentLogHash: true },
  });

  const prevLogHash = latest?.currentLogHash ?? "GENESIS";
  const now = new Date();
  const timestampIso = now.toISOString();
  const metadataJson = JSON.stringify(input.metadata ?? {});
  const actorId = input.actorId ?? null;

  const currentLogHash = computeAuditLogHash({
    prevLogHash,
    actorId,
    actorRole: input.actorRole,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId,
    metadataJson,
    timestampIso,
  });

  const signature = signDigest(currentLogHash);

  return tx.auditLog.create({
    data: {
      actorId,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      metadataJson,
      prevLogHash,
      currentLogHash,
      signature,
      timestamp: now,
    },
  });
}

export async function appendAuditLog(
  input: AuditEventInput,
  existingTx?: Prisma.TransactionClient
) {
  if (existingTx) {
    return writeAuditRow(existingTx, input);
  }
  return prisma.$transaction((tx) => writeAuditRow(tx, input));
}

export interface ChainLinkProof {
  id: string;
  action: string;
  prevHash: string;
  currentHash: string;
  prevLinkValid: boolean;
  hashMatch: boolean;
  signatureValid: boolean;
}

export interface AuditChainVerification {
  valid: boolean;
  totalChecked: number;
  brokenAtId?: string;
  reason?: string;
  verifiedAt: string;
  durationMs: number;
  publicKeyFingerprint: string;
  genesisPrevHash: string | null;
  headId: string | null;
  headHash: string | null;
  chainSteps: ChainLinkProof[];
}

function trimChainSteps(steps: ChainLinkProof[], brokenId?: string): ChainLinkProof[] {
  if (steps.length <= 16) return steps;
  const first = steps[0];
  const tail = steps.slice(-14);
  if (!brokenId) return [first, ...tail];
  const broken = steps.find((s) => s.id === brokenId);
  if (!broken || broken.id === first.id || tail.some((s) => s.id === broken.id)) {
    return [first, ...tail];
  }
  return [first, broken, ...tail.slice(1)];
}

/**
 * Walks every row in `AuditLog` from row 1..N verifying:
 *  - Chain linkage (`prevLogHash === previous.currentLogHash`, or "GENESIS" for row 1)
 *  - SHA-256 content hash recomputation
 *  - Ed25519 signature over `currentLogHash`
 */
export async function verifyAuditChain(): Promise<AuditChainVerification> {
  const t0 = performance.now();
  const rows = await prisma.auditLog.findMany({
    orderBy: { id: "asc" },
  });

  const publicKeyFingerprint = getPublicKeyFingerprint();
  const genesisPrevHash = rows[0]?.prevLogHash ?? null;
  const lastRow = rows[rows.length - 1];
  const headId = lastRow ? lastRow.id.toString() : null;
  const headHash = lastRow?.currentLogHash ?? null;

  let expectedPrevHash = "GENESIS";
  const allSteps: ChainLinkProof[] = [];

  for (const row of rows) {
    const rowId = row.id.toString();
    const prevLinkValid = row.prevLogHash === expectedPrevHash;

    const recomputedHash = computeAuditLogHash({
      prevLogHash: row.prevLogHash,
      actorId: row.actorId,
      actorRole: row.actorRole,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      metadataJson: row.metadataJson,
      timestampIso: row.timestamp.toISOString(),
    });

    const hashMatch = recomputedHash === row.currentLogHash;
    const signatureValid = verifyDigestSignature(row.currentLogHash, row.signature);

    allSteps.push({
      id: rowId,
      action: row.action,
      prevHash: row.prevLogHash,
      currentHash: row.currentLogHash,
      prevLinkValid,
      hashMatch,
      signatureValid,
    });

    if (!prevLinkValid) {
      return {
        valid: false,
        totalChecked: rows.length,
        brokenAtId: rowId,
        reason:
          expectedPrevHash === "GENESIS"
            ? "Genesis row link corrupted or first audit entry was deleted."
            : "Hash chain broken — a preceding audit entry was altered or deleted.",
        verifiedAt: new Date().toISOString(),
        durationMs: Math.max(1, Math.round(performance.now() - t0)),
        publicKeyFingerprint,
        genesisPrevHash,
        headId,
        headHash,
        chainSteps: trimChainSteps(allSteps, rowId),
      };
    }

    if (!hashMatch) {
      return {
        valid: false,
        totalChecked: rows.length,
        brokenAtId: rowId,
        reason: "Row payload hash mismatch — audit record fields were modified.",
        verifiedAt: new Date().toISOString(),
        durationMs: Math.max(1, Math.round(performance.now() - t0)),
        publicKeyFingerprint,
        genesisPrevHash,
        headId,
        headHash,
        chainSteps: trimChainSteps(allSteps, rowId),
      };
    }

    if (!signatureValid) {
      return {
        valid: false,
        totalChecked: rows.length,
        brokenAtId: rowId,
        reason:
          "Invalid Ed25519 digital signature — forged or tampered audit record.",
        verifiedAt: new Date().toISOString(),
        durationMs: Math.max(1, Math.round(performance.now() - t0)),
        publicKeyFingerprint,
        genesisPrevHash,
        headId,
        headHash,
        chainSteps: trimChainSteps(allSteps, rowId),
      };
    }

    expectedPrevHash = row.currentLogHash;
  }

  return {
    valid: true,
    totalChecked: rows.length,
    verifiedAt: new Date().toISOString(),
    durationMs: Math.max(1, Math.round(performance.now() - t0)),
    publicKeyFingerprint,
    genesisPrevHash,
    headId,
    headHash,
    chainSteps: trimChainSteps(allSteps),
  };
}
