import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { ROLE_HOME, requireApiSession } from "@/lib/rbac";
import { decryptField } from "@/lib/crypto";
import { verifyTotpCode } from "@/lib/mfa";
import { appendAuditLog } from "@/lib/audit";
import { extractFieldErrors, mfaVerifySchema } from "@/lib/validation";

export async function POST(request: NextRequest) {
  const guard = await requireApiSession(request, { requireMfa: false });
  if (!guard.ok) return guard.response;

  try {
    const body = await request.json();
    const parsed = mfaVerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Enter a 6-digit code.",
          fieldErrors: extractFieldErrors(parsed.error),
        },
        { status: 400 }
      );
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: guard.user.id },
      select: {
        id: true,
        role: true,
        mfaSecretEnc: true,
        mfaPendingSecretEnc: true,
      },
    });

    if (!dbUser) {
      return NextResponse.json(
        { error: "NOT_FOUND", message: "User not found." },
        { status: 404 }
      );
    }

    const isInitialEnrollment = !dbUser.mfaSecretEnc;
    const encryptedSecret = dbUser.mfaSecretEnc ?? dbUser.mfaPendingSecretEnc;

    if (!encryptedSecret) {
      return NextResponse.json(
        {
          error: "MFA_NOT_INITIALIZED",
          message: "Please generate your authenticator QR code first.",
        },
        { status: 400 }
      );
    }

    const rawSecret = decryptField(encryptedSecret);
    const valid = verifyTotpCode(rawSecret, parsed.data.code);

    if (!valid) {
      await appendAuditLog({
        actorId: dbUser.id,
        actorRole: dbUser.role,
        action: "MFA_FAILED",
        targetType: "Session",
        targetId: guard.session.id,
        metadata: {
          initialEnrollment: isInitialEnrollment,
          ipAddress: guard.ipAddress,
        },
      });
      return NextResponse.json(
        {
          error: "INVALID_TOTP",
          message: "Incorrect or expired 6-digit code. Please try again.",
          fieldErrors: {
            code: "Incorrect or expired 6-digit code. Please try again.",
          },
        },
        { status: 401 }
      );
    }

    await prisma.$transaction(async (tx) => {
      if (isInitialEnrollment && dbUser.mfaPendingSecretEnc) {
        await tx.user.update({
          where: { id: dbUser.id },
          data: {
            mfaEnabled: true,
            mfaSecretEnc: dbUser.mfaPendingSecretEnc,
            mfaPendingSecretEnc: null,
          },
        });
      }

      await tx.session.update({
        where: { id: guard.session.id },
        data: { mfaVerified: true },
      });

      await appendAuditLog(
        {
          actorId: dbUser.id,
          actorRole: dbUser.role,
          action: "MFA_VERIFIED",
          targetType: "Session",
          targetId: guard.session.id,
          metadata: {
            initialEnrollment: isInitialEnrollment,
            ipAddress: guard.ipAddress,
          },
        },
        tx
      );
    });

    return NextResponse.json({
      ok: true,
      redirectTo: ROLE_HOME[dbUser.role],
    });
  } catch {
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Unable to verify authenticator code." },
      { status: 500 }
    );
  }
}
