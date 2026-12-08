import { NextResponse, type NextRequest } from "next/server";
import { LoanStatus, Role } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import { verifyLoanDecision } from "@/lib/integrity";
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
    });
  }

  const result = verifyLoanDecision(loan);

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
      storedHash: result.storedHash,
      recomputedHash: result.recomputedHash,
    });
  }

  return NextResponse.json({
    valid: true,
    payloadHash: result.recomputedHash,
    message: "Ed25519 digital signature is intact.",
  });
}
