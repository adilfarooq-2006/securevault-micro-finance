import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import {
  decryptField,
  formatMaskedCnic,
  maskBankAccount,
  maskCurrency,
} from "@/lib/crypto";
import { appendAuditLog } from "@/lib/audit";

function parseRepaymentSummary(rawJson: string): string {
  try {
    const parsed = JSON.parse(rawJson) as { summary?: string };
    return parsed.summary ?? rawJson;
  } catch {
    return rawJson;
  }
}

export async function GET(request: NextRequest) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.LOAN_OFFICER, Role.AUDITOR],
  });
  if (!guard.ok) return guard.response;

  const profiles = await prisma.customerProfile.findMany({
    include: {
      user: {
        select: { id: true, fullName: true, email: true, createdAt: true },
      },
      _count: { select: { loans: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  const isOfficer = guard.user.role === Role.LOAN_OFFICER;

  await appendAuditLog({
    actorId: guard.user.id,
    actorRole: guard.user.role,
    action: isOfficer ? "PII_LIST_ACCESSED" : "CUSTOMER_LIST_VIEWED_MASKED",
    targetType: "CustomerProfile",
    targetId: "ALL",
    metadata: {
      recordCount: profiles.length,
      decrypted: isOfficer,
      ipAddress: guard.ipAddress,
    },
  });

  const customers = profiles.map((p) => {
    if (isOfficer) {
      return {
        id: p.id,
        userId: p.userId,
        fullName: p.user.fullName,
        email: p.user.email,
        cnic: decryptField(p.cnicCiphertext),
        cnicLast4: p.cnicLast4,
        monthlyIncome: decryptField(p.monthlyIncomeCiphertext),
        bankAccount: decryptField(p.bankAccountCiphertext),
        repaymentSummary: parseRepaymentSummary(
          decryptField(p.repaymentHistoryCiphertext)
        ),
        loanCount: p._count.loans,
        masked: false,
        updatedAt: p.updatedAt.toISOString(),
      };
    }

    return {
      id: p.id,
      userId: p.userId,
      fullName: p.user.fullName,
      email: p.user.email,
      cnic: formatMaskedCnic(p.cnicLast4),
      cnicLast4: p.cnicLast4,
      monthlyIncome: maskCurrency(),
      bankAccount: maskBankAccount(),
      repaymentSummary: "Masked (submit audit reason to view)",
      loanCount: p._count.loans,
      masked: true,
      updatedAt: p.updatedAt.toISOString(),
    };
  });

  return NextResponse.json({ customers });
}
