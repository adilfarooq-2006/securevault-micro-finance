import { NextResponse, type NextRequest } from "next/server";
import { LoanStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import {
  canonicalizeLoanDecision,
  getPublicKeyFingerprint,
  verifyDigestSignature,
  verifyLoanDecision,
} from "@/lib/integrity";
import { appendAuditLog } from "@/lib/audit";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.AUDITOR, Role.LOAN_OFFICER],
  });
  if (!guard.ok) return guard.response;

  const { id } = await ctx.params;
  if (!UUID_REGEX.test(id)) {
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
    await appendAuditLog({
      actorId: guard.user.id,
      actorRole: guard.user.role,
      action: "TAMPER_ALERT",
      targetType: "LoanApplication",
      targetId: loan.id,
      metadata: {
        reason: "TAMPERING_DETECTED",
        storedHash: result.storedHash,
        recomputedHash: result.recomputedHash,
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
