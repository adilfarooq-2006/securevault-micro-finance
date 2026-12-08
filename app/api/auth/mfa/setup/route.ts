import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import { generateTotpSetup } from "@/lib/mfa";
import { encryptField } from "@/lib/crypto";
import { appendAuditLog } from "@/lib/audit";

/**
 * Initiates TOTP enrollment for an authenticated user whose confirmed MFA secret
 * (`mfaSecretEnc`) is not yet configured.
 *
 * Security invariant: Once a user completes enrollment (`mfaSecretEnc != null`),
 * this endpoint refuses with 409 Conflict so a stolen password can never
 * overwrite an existing staff member's authenticator seed.
 */
export async function POST(request: NextRequest) {
  const guard = await requireApiSession(request, { requireMfa: false });
  if (!guard.ok) return guard.response;

  const dbUser = await prisma.user.findUnique({
    where: { id: guard.user.id },
    select: { id: true, email: true, role: true, mfaSecretEnc: true },
  });

  if (!dbUser) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "User not found." },
      { status: 404 }
    );
  }

  if (dbUser.mfaSecretEnc) {
    return NextResponse.json(
      {
        error: "MFA_ALREADY_ENROLLED",
        message: "Authenticator app is already configured for this account.",
      },
      { status: 409 }
    );
  }

  const setup = await generateTotpSetup(dbUser.email);
  const encryptedPendingSecret = encryptField(setup.secret);

  await prisma.user.update({
    where: { id: dbUser.id },
    data: { mfaPendingSecretEnc: encryptedPendingSecret },
  });

  await appendAuditLog({
    actorId: dbUser.id,
    actorRole: dbUser.role,
    action: "MFA_SETUP_INITIATED",
    targetType: "User",
    targetId: dbUser.id,
    metadata: { ipAddress: guard.ipAddress },
  });

  return NextResponse.json({
    qrCodeDataUrl: setup.qrCodeDataUrl,
    manualKey: setup.secret,
    otpauthUrl: setup.otpauthUrl,
  });
}
