import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import { decryptField } from "@/lib/crypto";
import { appendAuditLog } from "@/lib/audit";
import {
  extractFieldErrors,
  unmaskCustomerSchema,
  uuidSchema,
} from "@/lib/validation";

function parseRepaymentSummary(rawJson: string): string {
  try {
    const parsed = JSON.parse(rawJson) as { summary?: string };
    return parsed.summary ?? rawJson;
  } catch {
    return rawJson;
  }
}

/**
 * Balances Confidentiality vs. Auditability:
 * Auditors see masked PII by default, but may inspect decrypted fields for a
 * specific record only by recording a written compliance justification in the
 * immutable hash-chained audit trail.
 */
export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.AUDITOR],
  });
  if (!guard.ok) return guard.response;

  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json(
      { error: "INVALID_ID", message: "Invalid customer identifier." },
      { status: 400 }
    );
  }

  try {
    const body = await request.json();
    const parsed = unmaskCustomerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message:
            parsed.error.issues[0]?.message ?? "Audit justification required.",
          fieldErrors: extractFieldErrors(parsed.error),
        },
        { status: 400 }
      );
    }

    const profile = await prisma.customerProfile.findFirst({
      where: { OR: [{ id }, { userId: id }] },
      include: {
        user: { select: { id: true, fullName: true, email: true } },
      },
    });

    if (!profile) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "Customer profile not found." },
        { status: 404 }
      );
    }

    await appendAuditLog({
      actorId: guard.user.id,
      actorRole: guard.user.role,
      action: "AUDITOR_PII_UNMASKED",
      targetType: "CustomerProfile",
      targetId: profile.id,
      metadata: {
        reason: parsed.data.reason,
        ipAddress: guard.ipAddress,
      },
    });

    return NextResponse.json({
      customer: {
        id: profile.id,
        userId: profile.userId,
        fullName: profile.user.fullName,
        email: profile.user.email,
        cnic: decryptField(profile.cnicCiphertext),
        cnicLast4: profile.cnicLast4,
        monthlyIncome: decryptField(profile.monthlyIncomeCiphertext),
        bankAccount: decryptField(profile.bankAccountCiphertext),
        repaymentSummary: parseRepaymentSummary(
          decryptField(profile.repaymentHistoryCiphertext)
        ),
        masked: false,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Unable to unmask customer record." },
      { status: 500 }
    );
  }
}
