import { NextResponse, type NextRequest } from "next/server";
import { LoanStatus, Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import {
  canonicalizeLoanDecision,
  getPublicKeyFingerprint,
  verifyDigestSignature,
  verifyLoanDecision,
} from "@/lib/integrity";
import { appendAuditLog } from "@/lib/audit";
import { uuidSchema } from "@/lib/validation";

export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.AUDITOR, Role.LOAN_OFFICER],
  });
  if (!guard.ok) return guard.response;

  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: "INVALID_ID", message: "Invalid loan identifier." },
      { status: 400 }
    );
  }

  const t0 = performance.now();
  const loan = await prisma.loanApplication.findUnique({
    where: { id },
  });

  if (!loan) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "Loan application not found." },
      { status: 404 }
    );
  }

  if (loan.status === LoanStatus.PENDING) {
    return NextResponse.json({
      valid: true,
      reason: "UNSIGNED",
      message: "Loan application is still pending a decision.",
      durationMs: Math.max(1, Math.round(performance.now() - t0)),
      verifiedAt: new Date().toISOString(),
    });
  }

  const result = verifyLoanDecision(loan);
  const canonicalPayload = JSON.parse(canonicalizeLoanDecision(loan)) as Record<
    string,
    unknown
  >;
  const hashMatch = Boolean(
    loan.decisionPayloadHash &&
      result.recomputedHash === loan.decisionPayloadHash
  );
  const signatureValid = Boolean(
    loan.decisionSignature &&
      verifyDigestSignature(result.recomputedHash, loan.decisionSignature)
  );
  const publicKeyFingerprint = getPublicKeyFingerprint();
  const durationMs = Math.max(1, Math.round(performance.now() - t0));
  const verifiedAt = new Date().toISOString();

  if (!result.valid) {
    // Reconstruct the authentic signed snapshot recorded at decision time
    const decisionLogs = await prisma.auditLog.findMany({
      where: {
        targetType: "LoanApplication",
        targetId: loan.id,
        action: { in: ["LOAN_APPROVED", "LOAN_REJECTED"] },
      },
      orderBy: { id: "desc" },
      select: { metadataJson: true },
    });

    let previousState: Record<string, unknown> | null = null;
    for (const log of decisionLogs) {
      try {
        const parsedMeta = JSON.parse(log.metadataJson) as {
          updatedState?: Record<string, unknown>;
          decisionPayloadHash?: string;
        };
        if (parsedMeta.updatedState) {
          if (
            loan.decisionPayloadHash &&
            parsedMeta.decisionPayloadHash === loan.decisionPayloadHash
          ) {
            previousState = parsedMeta.updatedState;
            break;
          }
          if (!previousState) {
            previousState = parsedMeta.updatedState;
          }
        }
      } catch {
        // Ignore malformed snapshot row and try earlier rows
      }
    }

    const currentState: Record<string, unknown> = {
      status: loan.status,
      requestedAmount: loan.requestedAmount,
      termMonths: loan.termMonths,
      purpose: loan.purpose,
      decidedById: loan.decidedById ?? "",
      decidedAt: loan.decidedAt?.toISOString() ?? "",
      decisionNotes: loan.decisionNotes ?? "",
    };

    const changedFields: Array<{
      field: string;
      previous: unknown;
      current: unknown;
    }> = [];

    if (previousState) {
      const keys = new Set([
        ...Object.keys(previousState),
        ...Object.keys(currentState),
      ]);
      for (const field of keys) {
        if (String(previousState[field] ?? "") !== String(currentState[field] ?? "")) {
          changedFields.push({
            field,
            previous: previousState[field] ?? null,
            current: currentState[field] ?? null,
          });
        }
      }
    }

    await appendAuditLog({
      actorId: guard.user.id,
      actorRole: guard.user.role,
      action: "VIEWED_TAMPER_ALERT",
      targetType: "LoanApplication",
      targetId: loan.id,
      metadata: {
        reason: "TAMPERING_DETECTED",
        note: "Tampering occurred outside the application and was detected during integrity verification.",
        storedHash: result.storedHash,
        recomputedHash: result.recomputedHash,
        previousState,
        updatedState: currentState,
        changedFields,
        ipAddress: guard.ipAddress,
      },
    });

    return NextResponse.json({
      valid: false,
      reason: "TAMPERING_DETECTED",
      message:
        "Ed25519 signature verification failed — loan record was modified after signing.",
      algorithm: { hash: "SHA-256", signature: "Ed25519" },
      publicKeyFingerprint,
      canonicalPayload,
      previousState,
      currentState,
      changedFields,
      storedHash: result.storedHash,
      recomputedHash: result.recomputedHash,
      hashMatch,
      signatureBase64: loan.decisionSignature,
      signatureValid,
      durationMs,
      verifiedAt,
    });
  }

  return NextResponse.json({
    valid: true,
    payloadHash: result.recomputedHash,
    message: "Ed25519 digital signature is intact.",
    algorithm: { hash: "SHA-256", signature: "Ed25519" },
    publicKeyFingerprint,
    canonicalPayload,
    storedHash: result.storedHash,
    recomputedHash: result.recomputedHash,
    hashMatch,
    signatureBase64: loan.decisionSignature,
    signatureValid,
    durationMs,
    verifiedAt,
  });
}
