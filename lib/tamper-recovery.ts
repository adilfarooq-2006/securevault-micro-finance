/**
 * SecureVault — Controlled Cryptographic Tamper Recovery (IT Operations)
 *
 * Separation of Duties:
 *  - Compliance Auditors stay strictly read-only (detect & inspect tampering).
 *  - Loan Officers cannot overwrite signed decisions (preserves non-repudiation).
 *  - IT Operations can restore tampered LoanApplication rows ONLY back to the
 *    exact baseline snapshot stored in the verified SHA-256 + Ed25519 AuditLog
 *    chain, and ONLY if that snapshot re-validates against the loan's Ed25519
 *    digital signature. Zero customer PII is ever queried or exposed here.
 */

import { LoanStatus } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { verifyAuditChain } from "@/lib/audit";
import { verifyLoanDecision } from "@/lib/integrity";

export interface TamperedFieldDiff {
  field: string;
  previous: unknown;
  current: unknown;
}

export interface TamperedLoanIncident {
  loanId: string;
  currentStatus: string;
  changedFields: TamperedFieldDiff[];
  storedHash: string | null;
  recomputedHash: string;
  sourceAuditLogId: string | null;
  canRestore: boolean;
  restoreBlockedReason: string | null;
}

export interface RestorableLoanData {
  status: LoanStatus;
  requestedAmount: number;
  termMonths: number;
  purpose: string;
  decidedById: string | null;
  decidedAt: Date | null;
  decisionNotes: string | null;
  decisionPayloadHash: string;
}

export type LoanRestoreInspection =
  | {
      ok: true;
      loanId: string;
      sourceAuditLogId: string;
      previousState: Record<string, unknown>;
      restoredState: Record<string, unknown>;
      changedFields: TamperedFieldDiff[];
      restoredData: RestorableLoanData;
      verifiedPayloadHash: string;
    }
  | {
      ok: false;
      httpStatus: number;
      error: string;
      message: string;
    };

interface LoanSnapshotSource {
  id: string;
  customerProfileId: string;
  requestedAmount: number;
  termMonths: number;
  purpose: string;
  status: LoanStatus;
  decidedById: string | null;
  decidedAt: Date | null;
  decisionNotes: string | null;
  decisionPayloadHash: string | null;
  decisionSignature: string | null;
}

function buildLoanState(loan: {
  status: string;
  requestedAmount: number;
  termMonths: number;
  purpose: string;
  decidedById: string | null;
  decidedAt: Date | null;
  decisionNotes: string | null;
}): Record<string, unknown> {
  return {
    status: loan.status,
    requestedAmount: loan.requestedAmount,
    termMonths: loan.termMonths,
    purpose: loan.purpose,
    decidedById: loan.decidedById ?? "",
    decidedAt: loan.decidedAt ? loan.decidedAt.toISOString() : "",
    decisionNotes: loan.decisionNotes ?? "",
  };
}

function computeFieldDiffs(
  verifiedState: Record<string, unknown>,
  currentState: Record<string, unknown>
): TamperedFieldDiff[] {
  const keys = new Set([
    ...Object.keys(verifiedState),
    ...Object.keys(currentState),
  ]);
  const diffs: TamperedFieldDiff[] = [];
  for (const field of keys) {
    if (String(verifiedState[field] ?? "") !== String(currentState[field] ?? "")) {
      diffs.push({
        field,
        previous: verifiedState[field] ?? null,
        current: currentState[field] ?? null,
      });
    }
  }
  return diffs;
}

async function evaluateLoanSnapshot(
  loan: LoanSnapshotSource,
  chainValid: boolean
): Promise<
  | {
      ok: true;
      sourceAuditLogId: string;
      previousState: Record<string, unknown>;
      restoredState: Record<string, unknown>;
      changedFields: TamperedFieldDiff[];
      restoredData: RestorableLoanData;
      verifiedPayloadHash: string;
    }
  | {
      ok: false;
      sourceAuditLogId: string | null;
      changedFields: TamperedFieldDiff[];
      error: "AUDIT_CHAIN_COMPROMISED" | "SNAPSHOT_UNAVAILABLE" | "SNAPSHOT_VERIFICATION_FAILED";
      reason: string;
    }
> {
  const currentState = buildLoanState(loan);

  const decisionLogs = await prisma.auditLog.findMany({
    where: {
      targetType: "LoanApplication",
      targetId: loan.id,
      action: { in: ["LOAN_APPROVED", "LOAN_REJECTED"] },
    },
    orderBy: { id: "desc" },
    select: { id: true, metadataJson: true },
  });

  if (decisionLogs.length === 0) {
    return {
      ok: false,
      sourceAuditLogId: null,
      changedFields: [],
      error: chainValid ? "SNAPSHOT_UNAVAILABLE" : "AUDIT_CHAIN_COMPROMISED",
      reason: chainValid
        ? "No signed decision snapshot exists in the audit log for this loan."
        : "Audit log hash chain integrity check failed; snapshot cannot be trusted.",
    };
  }

  let fallbackFailure: {
    sourceAuditLogId: string;
    changedFields: TamperedFieldDiff[];
    error: "AUDIT_CHAIN_COMPROMISED" | "SNAPSHOT_UNAVAILABLE" | "SNAPSHOT_VERIFICATION_FAILED";
    reason: string;
    hashMatched: boolean;
  } | null = null;

  for (const decisionLog of decisionLogs) {
    const sourceAuditLogId = decisionLog.id.toString();

    let parsedMeta: {
      updatedState?: Record<string, unknown>;
      decisionPayloadHash?: unknown;
    };
    try {
      parsedMeta = JSON.parse(decisionLog.metadataJson) as {
        updatedState?: Record<string, unknown>;
        decisionPayloadHash?: unknown;
      };
    } catch {
      if (!fallbackFailure) {
        fallbackFailure = {
          sourceAuditLogId,
          changedFields: [],
          error: "SNAPSHOT_UNAVAILABLE",
          reason: "Signed audit snapshot metadata is malformed.",
          hashMatched: false,
        };
      }
      continue;
    }

    const snap = parsedMeta.updatedState;
    if (!snap || typeof snap !== "object") {
      if (!fallbackFailure) {
        fallbackFailure = {
          sourceAuditLogId,
          changedFields: [],
          error: "SNAPSHOT_UNAVAILABLE",
          reason: "Signed decision snapshot is missing updatedState.",
          hashMatched: false,
        };
      }
      continue;
    }

    const statusVal = snap.status;
    const requestedAmount = snap.requestedAmount;
    const termMonths = snap.termMonths;
    const purpose = snap.purpose;
    const decidedByIdRaw = snap.decidedById;
    const decidedAtRaw = snap.decidedAt;
    const decisionNotesRaw = snap.decisionNotes;

    if (
      (statusVal !== LoanStatus.APPROVED && statusVal !== LoanStatus.REJECTED) ||
      typeof requestedAmount !== "number" ||
      !Number.isInteger(requestedAmount) ||
      typeof termMonths !== "number" ||
      !Number.isInteger(termMonths) ||
      typeof purpose !== "string"
    ) {
      if (!fallbackFailure) {
        fallbackFailure = {
          sourceAuditLogId,
          changedFields: [],
          error: "SNAPSHOT_UNAVAILABLE",
          reason: "Signed decision snapshot contains invalid loan field types.",
          hashMatched: false,
        };
      }
      continue;
    }

    let decidedAt: Date | null = null;
    if (typeof decidedAtRaw === "string" && decidedAtRaw.length > 0) {
      const parsedDate = new Date(decidedAtRaw);
      if (Number.isNaN(parsedDate.getTime())) {
        if (!fallbackFailure) {
          fallbackFailure = {
            sourceAuditLogId,
            changedFields: [],
            error: "SNAPSHOT_UNAVAILABLE",
            reason: "Signed decision snapshot has an invalid decidedAt timestamp.",
            hashMatched: false,
          };
        }
        continue;
      }
      decidedAt = parsedDate;
    }

    const decidedById =
      typeof decidedByIdRaw === "string" && decidedByIdRaw.length > 0
        ? decidedByIdRaw
        : null;
    const decisionNotes =
      typeof decisionNotesRaw === "string" && decisionNotesRaw.length > 0
        ? decisionNotesRaw
        : null;

    const expectedPayloadHash =
      typeof parsedMeta.decisionPayloadHash === "string" &&
      parsedMeta.decisionPayloadHash.length > 0
        ? parsedMeta.decisionPayloadHash
        : loan.decisionPayloadHash;

    const candidate = {
      id: loan.id,
      customerProfileId: loan.customerProfileId,
      requestedAmount,
      termMonths,
      purpose,
      status: statusVal,
      decidedById,
      decidedAt,
      decisionNotes,
      decisionPayloadHash: expectedPayloadHash,
      decisionSignature: loan.decisionSignature,
    };

    const restoredState = buildLoanState(candidate);
    const changedFields = computeFieldDiffs(restoredState, currentState);
    const hashMatched =
      Boolean(loan.decisionPayloadHash) &&
      expectedPayloadHash === loan.decisionPayloadHash;

    if (!chainValid) {
      if (!fallbackFailure || (!fallbackFailure.hashMatched && hashMatched)) {
        fallbackFailure = {
          sourceAuditLogId,
          changedFields,
          error: "AUDIT_CHAIN_COMPROMISED",
          reason:
            "Audit log hash chain verification failed; automated restore is blocked until the audit trail is restored.",
          hashMatched,
        };
      }
      continue;
    }

    const verified = verifyLoanDecision(candidate);
    if (verified.valid && expectedPayloadHash) {
      return {
        ok: true,
        sourceAuditLogId,
        previousState: currentState,
        restoredState,
        changedFields,
        verifiedPayloadHash: verified.recomputedHash,
        restoredData: {
          status: statusVal,
          requestedAmount,
          termMonths,
          purpose,
          decidedById,
          decidedAt,
          decisionNotes,
          decisionPayloadHash: expectedPayloadHash,
        },
      };
    }

    if (!fallbackFailure || (!fallbackFailure.hashMatched && hashMatched)) {
      fallbackFailure = {
        sourceAuditLogId,
        changedFields,
        error: "SNAPSHOT_VERIFICATION_FAILED",
        reason:
          "Snapshot does not pass Ed25519 signature verification against the stored loan signature.",
        hashMatched,
      };
    }
  }

  return {
    ok: false,
    sourceAuditLogId: fallbackFailure?.sourceAuditLogId ?? null,
    changedFields: fallbackFailure?.changedFields ?? [],
    error: fallbackFailure?.error ?? "SNAPSHOT_VERIFICATION_FAILED",
    reason:
      fallbackFailure?.reason ??
      "Snapshot does not pass Ed25519 signature verification against the stored loan signature.",
  };
}

/**
 * Scans all signed/decided loans and returns active tampering incidents
 * with strictly zero customer PII.
 */
export async function findTamperedLoans(): Promise<TamperedLoanIncident[]> {
  const candidates = await prisma.loanApplication.findMany({
    where: {
      OR: [
        { status: { not: LoanStatus.PENDING } },
        { decisionSignature: { not: null } },
        { decisionPayloadHash: { not: null } },
      ],
    },
    select: {
      id: true,
      customerProfileId: true,
      requestedAmount: true,
      termMonths: true,
      purpose: true,
      status: true,
      decidedById: true,
      decidedAt: true,
      decisionNotes: true,
      decisionPayloadHash: true,
      decisionSignature: true,
    },
    orderBy: { createdAt: "desc" },
  });

  const tampered = candidates
    .map((loan) => ({ loan, check: verifyLoanDecision(loan) }))
    .filter(({ check }) => !check.valid);

  if (tampered.length === 0) {
    return [];
  }

  const chain = await verifyAuditChain();

  return Promise.all(
    tampered.map(async ({ loan, check }) => {
      const evaluated = await evaluateLoanSnapshot(loan, chain.valid);
      if (evaluated.ok) {
        return {
          loanId: loan.id,
          currentStatus: loan.status,
          changedFields: evaluated.changedFields,
          storedHash: check.storedHash,
          recomputedHash: check.recomputedHash,
          sourceAuditLogId: evaluated.sourceAuditLogId,
          canRestore: true,
          restoreBlockedReason: null,
        };
      }

      return {
        loanId: loan.id,
        currentStatus: loan.status,
        changedFields: evaluated.changedFields,
        storedHash: check.storedHash,
        recomputedHash: check.recomputedHash,
        sourceAuditLogId: evaluated.sourceAuditLogId,
        canRestore: false,
        restoreBlockedReason: evaluated.reason,
      };
    })
  );
}

/**
 * Performs full cryptographic gating before IT Ops restores a tampered loan.
 */
export async function inspectLoanForRestore(
  loanId: string
): Promise<LoanRestoreInspection> {
  const loan = await prisma.loanApplication.findUnique({
    where: { id: loanId },
    select: {
      id: true,
      customerProfileId: true,
      requestedAmount: true,
      termMonths: true,
      purpose: true,
      status: true,
      decidedById: true,
      decidedAt: true,
      decisionNotes: true,
      decisionPayloadHash: true,
      decisionSignature: true,
    },
  });

  if (!loan) {
    return {
      ok: false,
      httpStatus: 404,
      error: "NOT_FOUND",
      message: "Loan application not found.",
    };
  }

  const currentCheck = verifyLoanDecision(loan);
  if (currentCheck.valid) {
    return {
      ok: false,
      httpStatus: 409,
      error: "ALREADY_INTACT",
      message: "Loan record already passes Ed25519 signature verification.",
    };
  }

  const chain = await verifyAuditChain();
  const evaluated = await evaluateLoanSnapshot(loan, chain.valid);

  if (!evaluated.ok) {
    return {
      ok: false,
      httpStatus: 409,
      error: evaluated.error,
      message: evaluated.reason,
    };
  }

  return {
    ok: true,
    loanId: loan.id,
    sourceAuditLogId: evaluated.sourceAuditLogId,
    previousState: evaluated.previousState,
    restoredState: evaluated.restoredState,
    changedFields: evaluated.changedFields,
    restoredData: evaluated.restoredData,
    verifiedPayloadHash: evaluated.verifiedPayloadHash,
  };
}
