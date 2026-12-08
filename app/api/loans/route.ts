import { NextResponse, type NextRequest } from "next/server";
import { LoanStatus, Role } from "@/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import { verifyLoanDecision } from "@/lib/integrity";
import { appendAuditLog } from "@/lib/audit";

const createLoanSchema = z.object({
  requestedAmount: z.coerce
    .number()
    .int()
    .min(5000, "Minimum loan amount is PKR 5,000")
    .max(1000000, "Maximum micro-loan amount is PKR 1,000,000"),
  termMonths: z.coerce
    .number()
    .int()
    .min(3, "Minimum repayment term is 3 months")
    .max(60, "Maximum repayment term is 60 months"),
  purpose: z
    .string()
    .trim()
    .min(5, "Briefly describe the loan purpose")
    .max(240),
});

export async function GET(request: NextRequest) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.CUSTOMER, Role.LOAN_OFFICER, Role.AUDITOR],
  });
  if (!guard.ok) return guard.response;

  const where =
    guard.user.role === Role.CUSTOMER
      ? { customerProfile: { userId: guard.user.id } }
      : {};

  const loans = await prisma.loanApplication.findMany({
    where,
    include: {
      customerProfile: {
        select: {
          id: true,
          cnicLast4: true,
          user: { select: { id: true, fullName: true, email: true } },
        },
      },
      decidedBy: {
        select: { id: true, fullName: true, email: true },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  const serialized = loans.map((loan) => {
    const verification = verifyLoanDecision(loan);
    return {
      id: loan.id,
      customerProfileId: loan.customerProfileId,
      customerName: loan.customerProfile.user.fullName,
      customerEmail: loan.customerProfile.user.email,
      cnicLast4: loan.customerProfile.cnicLast4,
      requestedAmount: loan.requestedAmount,
      termMonths: loan.termMonths,
      purpose: loan.purpose,
      status: loan.status,
      decidedByName: loan.decidedBy?.fullName ?? null,
      decidedAt: loan.decidedAt?.toISOString() ?? null,
      decisionNotes: loan.decisionNotes,
      signatureStatus:
        loan.status === LoanStatus.PENDING
          ? "UNSIGNED"
          : verification.valid
            ? "VALID"
            : "TAMPERED",
      createdAt: loan.createdAt.toISOString(),
    };
  });

  return NextResponse.json({ loans: serialized });
}

export async function POST(request: NextRequest) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.CUSTOMER],
  });
  if (!guard.ok) return guard.response;

  try {
    const body = await request.json();
    const parsed = createLoanSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid loan request.",
        },
        { status: 400 }
      );
    }

    const profile = await prisma.customerProfile.findUnique({
      where: { userId: guard.user.id },
      select: { id: true },
    });

    if (!profile) {
      return NextResponse.json(
        {
          error: "PROFILE_MISSING",
          message: "Customer profile not found for this account.",
        },
        { status: 404 }
      );
    }

    const loan = await prisma.loanApplication.create({
      data: {
        customerProfileId: profile.id,
        requestedAmount: parsed.data.requestedAmount,
        termMonths: parsed.data.termMonths,
        purpose: parsed.data.purpose,
        status: LoanStatus.PENDING,
      },
    });

    await appendAuditLog({
      actorId: guard.user.id,
      actorRole: guard.user.role,
      action: "LOAN_APPLIED",
      targetType: "LoanApplication",
      targetId: loan.id,
      metadata: {
        requestedAmount: loan.requestedAmount,
        termMonths: loan.termMonths,
        ipAddress: guard.ipAddress,
      },
    });

    return NextResponse.json(
      {
        loan: {
          id: loan.id,
          requestedAmount: loan.requestedAmount,
          termMonths: loan.termMonths,
          purpose: loan.purpose,
          status: loan.status,
          signatureStatus: "UNSIGNED",
          createdAt: loan.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch {
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Unable to submit loan application." },
      { status: 500 }
    );
  }
}
