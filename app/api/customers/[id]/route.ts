import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import {
  decryptField,
  encryptField,
  extractCnicLast4,
  formatMaskedCnic,
  maskBankAccount,
  maskCurrency,
} from "@/lib/crypto";
import { appendAuditLog } from "@/lib/audit";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const updateProfileSchema = z.object({
  cnic: z.string().trim().min(5).max(30).optional(),
  monthlyIncome: z.coerce.number().int().min(1000).max(100000000).optional(),
  bankAccount: z.string().trim().min(8).max(40).optional(),
  repaymentSummary: z.string().trim().min(2).max(240).optional(),
});

function parseRepaymentSummary(rawJson: string): string {
  try {
    const parsed = JSON.parse(rawJson) as { summary?: string };
    return parsed.summary ?? rawJson;
  } catch {
    return rawJson;
  }
}

export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.CUSTOMER, Role.LOAN_OFFICER, Role.AUDITOR],
  });
  if (!guard.ok) return guard.response;

  const { id } = await ctx.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json(
      { error: "INVALID_ID", message: "Invalid customer identifier." },
      { status: 400 }
    );
  }

  const profile = await prisma.customerProfile.findFirst({
    where: { OR: [{ userId: id }, { id }] },
    include: {
      user: { select: { id: true, fullName: true, email: true } },
    },
  });

  // Object-level ownership check (prevents horizontal privilege escalation / IDOR)
  if (guard.user.role === Role.CUSTOMER) {
    if (!profile || profile.userId !== guard.user.id) {
      await appendAuditLog({
        actorId: guard.user.id,
        actorRole: guard.user.role,
        action: "ACCESS_DENIED",
        targetType: "CustomerProfile",
        targetId: id,
        metadata: { reason: "IDOR_BLOCKED", ipAddress: guard.ipAddress },
      });
      return NextResponse.json(
        {
          error: "FORBIDDEN",
          message: "You may only view your own customer profile.",
        },
        { status: 403 }
      );
    }
  }

  if (!profile) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "Customer profile not found." },
      { status: 404 }
    );
  }

  const shouldDecrypt =
    guard.user.role === Role.CUSTOMER || guard.user.role === Role.LOAN_OFFICER;

  await appendAuditLog({
    actorId: guard.user.id,
    actorRole: guard.user.role,
    action: "RECORD_VIEWED",
    targetType: "CustomerProfile",
    targetId: profile.id,
    metadata: { decrypted: shouldDecrypt, ipAddress: guard.ipAddress },
  });

  if (shouldDecrypt) {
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
        updatedAt: profile.updatedAt.toISOString(),
      },
    });
  }

  return NextResponse.json({
    customer: {
      id: profile.id,
      userId: profile.userId,
      fullName: profile.user.fullName,
      email: profile.user.email,
      cnic: formatMaskedCnic(profile.cnicLast4),
      cnicLast4: profile.cnicLast4,
      monthlyIncome: maskCurrency(),
      bankAccount: maskBankAccount(),
      repaymentSummary: "Masked (submit audit reason to view)",
      masked: true,
      updatedAt: profile.updatedAt.toISOString(),
    },
  });
}

export async function PATCH(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.CUSTOMER],
  });
  if (!guard.ok) return guard.response;

  const { id } = await ctx.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json(
      { error: "INVALID_ID", message: "Invalid customer identifier." },
      { status: 400 }
    );
  }

  const profile = await prisma.customerProfile.findFirst({
    where: { OR: [{ userId: id }, { id }] },
  });

  if (!profile || profile.userId !== guard.user.id) {
    await appendAuditLog({
      actorId: guard.user.id,
      actorRole: guard.user.role,
      action: "ACCESS_DENIED",
      targetType: "CustomerProfile",
      targetId: id,
      metadata: { reason: "IDOR_UPDATE_BLOCKED", ipAddress: guard.ipAddress },
    });
    return NextResponse.json(
      {
        error: "FORBIDDEN",
        message: "You may only update your own financial profile.",
      },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const parsed = updateProfileSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid profile data.",
        },
        { status: 400 }
      );
    }

    const data: {
      cnicCiphertext?: string;
      cnicLast4?: string;
      monthlyIncomeCiphertext?: string;
      bankAccountCiphertext?: string;
      repaymentHistoryCiphertext?: string;
    } = {};

    const updatedFields: string[] = [];

    if (parsed.data.cnic !== undefined) {
      data.cnicCiphertext = encryptField(parsed.data.cnic);
      data.cnicLast4 = extractCnicLast4(parsed.data.cnic);
      updatedFields.push("cnic");
    }
    if (parsed.data.monthlyIncome !== undefined) {
      data.monthlyIncomeCiphertext = encryptField(
        String(parsed.data.monthlyIncome)
      );
      updatedFields.push("monthlyIncome");
    }
    if (parsed.data.bankAccount !== undefined) {
      data.bankAccountCiphertext = encryptField(parsed.data.bankAccount);
      updatedFields.push("bankAccount");
    }
    if (parsed.data.repaymentSummary !== undefined) {
      data.repaymentHistoryCiphertext = encryptField(
        JSON.stringify({ summary: parsed.data.repaymentSummary })
      );
      updatedFields.push("repaymentHistory");
    }

    if (updatedFields.length === 0) {
      return NextResponse.json(
        { error: "NO_CHANGES", message: "No fields provided to update." },
        { status: 400 }
      );
    }

    const previousState = {
      cnicLast4: profile.cnicLast4,
      cnicCipherPrefix: profile.cnicCiphertext.slice(0, 18),
      incomeCipherPrefix: profile.monthlyIncomeCiphertext.slice(0, 18),
      bankCipherPrefix: profile.bankAccountCiphertext.slice(0, 18),
      repaymentCipherPrefix: profile.repaymentHistoryCiphertext.slice(0, 18),
    };

    const updated = await prisma.customerProfile.update({
      where: { id: profile.id },
      data,
    });

    const updatedState = {
      cnicLast4: updated.cnicLast4,
      cnicCipherPrefix: updated.cnicCiphertext.slice(0, 18),
      incomeCipherPrefix: updated.monthlyIncomeCiphertext.slice(0, 18),
      bankCipherPrefix: updated.bankAccountCiphertext.slice(0, 18),
      repaymentCipherPrefix: updated.repaymentHistoryCiphertext.slice(0, 18),
    };

    await appendAuditLog({
      actorId: guard.user.id,
      actorRole: guard.user.role,
      action: "PROFILE_UPDATED",
      targetType: "CustomerProfile",
      targetId: profile.id,
      metadata: {
        fieldsUpdated: updatedFields,
        reencryptedWithFreshIv: true,
        previousState,
        updatedState,
        ipAddress: guard.ipAddress,
      },
    });

    return NextResponse.json({
      customer: {
        id: updated.id,
        userId: updated.userId,
        cnic: decryptField(updated.cnicCiphertext),
        cnicLast4: updated.cnicLast4,
        monthlyIncome: decryptField(updated.monthlyIncomeCiphertext),
        bankAccount: decryptField(updated.bankAccountCiphertext),
        repaymentSummary: parseRepaymentSummary(
          decryptField(updated.repaymentHistoryCiphertext)
        ),
        updatedAt: updated.updatedAt.toISOString(),
      },
    });
  } catch {
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Unable to update profile." },
      { status: 500 }
    );
  }
}
