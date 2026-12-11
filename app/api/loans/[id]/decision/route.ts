import { NextResponse, type NextRequest } from "next/server";
import { LoanStatus, Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import { signLoanDecision } from "@/lib/integrity";
import { appendAuditLog } from "@/lib/audit";
import {
  extractFieldErrors,
  loanDecisionSchema,
  uuidSchema,
} from "@/lib/validation";

export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.LOAN_OFFICER],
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
    const body = await request.json();
    const parsed = loanDecisionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid decision payload.",
          fieldErrors: extractFieldErrors(parsed.error),
        },
        { status: 400 }
      );
    }

    const existing = await prisma.loanApplication.findUnique({
      where: { id },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "Loan application not found." },
        { status: 404 }
      );
    }

    if (
      existing.status !== LoanStatus.PENDING ||
      existing.decisionPayloadHash ||
      existing.decisionSignature
    ) {
      return NextResponse.json(
        {
          error: "ALREADY_DECIDED",
          message:
            "This loan application already has a signed decision or failed integrity check and cannot be re-decided.",
        },
        { status: 409 }
      );
    }

    const decidedAt = new Date();
    const nextStatus =
      parsed.data.status === "APPROVED"
        ? LoanStatus.APPROVED
        : LoanStatus.REJECTED;
    const notes = parsed.data.decisionNotes;

    const { decisionPayloadHash, decisionSignature } = signLoanDecision({
      id: existing.id,
      customerProfileId: existing.customerProfileId,
      requestedAmount: existing.requestedAmount,
      termMonths: existing.termMonths,
      purpose: existing.purpose,
      status: nextStatus,
      decidedById: guard.user.id,
      decidedAt,
      decisionNotes: notes,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const saved = await tx.loanApplication.update({
        where: { id: existing.id },
        data: {
          status: nextStatus,
          decidedById: guard.user.id,
          decidedAt,
          decisionNotes: notes,
          decisionPayloadHash,
          decisionSignature,
        },
      });

      await appendAuditLog(
        {
          actorId: guard.user.id,
          actorRole: guard.user.role,
          action:
            nextStatus === LoanStatus.APPROVED
              ? "LOAN_APPROVED"
              : "LOAN_REJECTED",
          targetType: "LoanApplication",
          targetId: saved.id,
          metadata: {
            requestedAmount: saved.requestedAmount,
            termMonths: saved.termMonths,
            decisionPayloadHash,
            ipAddress: guard.ipAddress,
            previousState: {
              status: existing.status,
              requestedAmount: existing.requestedAmount,
              termMonths: existing.termMonths,
              purpose: existing.purpose,
            },
            updatedState: {
              status: saved.status,
              requestedAmount: saved.requestedAmount,
              termMonths: saved.termMonths,
              purpose: saved.purpose,
              decidedById: saved.decidedById ?? "",
              decidedAt: saved.decidedAt?.toISOString() ?? "",
              decisionNotes: saved.decisionNotes ?? "",
            },
          },
        },
        tx
      );

      return saved;
    });

    return NextResponse.json({
      loan: {
        id: updated.id,
        status: updated.status,
        decidedAt: updated.decidedAt?.toISOString() ?? null,
        decisionNotes: updated.decisionNotes,
        decisionPayloadHash: updated.decisionPayloadHash,
        signatureStatus: "VALID",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Unable to record loan decision." },
      { status: 500 }
    );
  }
}
