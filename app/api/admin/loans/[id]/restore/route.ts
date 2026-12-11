import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import { appendAuditLog } from "@/lib/audit";
import { inspectLoanForRestore } from "@/lib/tamper-recovery";
import {
  extractFieldErrors,
  restoreLoanSchema,
  uuidSchema,
} from "@/lib/validation";

export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.IT_OPS],
  });
  if (!guard.ok) return guard.response;

  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: "INVALID_ID", message: "Invalid loan identifier." },
      { status: 400 }
    );
  }

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: "Incident resolution note is required.",
          fieldErrors: { reason: "Incident resolution note is required." },
        },
        { status: 400 }
      );
    }

    const parsed = restoreLoanSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message:
            parsed.error.issues[0]?.message ?? "Invalid resolution payload.",
          fieldErrors: extractFieldErrors(parsed.error),
        },
        { status: 400 }
      );
    }

    const inspection = await inspectLoanForRestore(id);
    if (!inspection.ok) {
      return NextResponse.json(
        { error: inspection.error, message: inspection.message },
        { status: inspection.httpStatus }
      );
    }

    const auditRow = await prisma.$transaction(async (tx) => {
      await tx.loanApplication.update({
        where: { id },
        data: inspection.restoredData,
      });

      return appendAuditLog(
        {
          actorId: guard.user.id,
          actorRole: guard.user.role,
          action: "TAMPER_RESOLVED",
          targetType: "LoanApplication",
          targetId: id,
          metadata: {
            reason: parsed.data.reason,
            sourceAuditLogId: inspection.sourceAuditLogId,
            verifiedPayloadHash: inspection.verifiedPayloadHash,
            restoredFields: inspection.changedFields,
            previousState: inspection.previousState,
            updatedState: inspection.restoredState,
            ipAddress: guard.ipAddress,
          },
        },
        tx
      );
    });

    return NextResponse.json({
      restored: true,
      loanId: id,
      sourceAuditLogId: inspection.sourceAuditLogId,
      verifiedPayloadHash: inspection.verifiedPayloadHash,
      restoredFields: inspection.changedFields,
      auditLogId: auditRow.id.toString(),
      message:
        "Loan record restored to its cryptographically verified Ed25519-signed state.",
    });
  } catch {
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Unable to restore tampered loan." },
      { status: 500 }
    );
  }
}
