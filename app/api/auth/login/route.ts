import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { verifyPassword } from "@/lib/password";
import {
  attachSessionCookie,
  createUserSession,
  extractClientMetadata,
  isStaffRole,
} from "@/lib/session";
import { appendAuditLog } from "@/lib/audit";
import { ROLE_HOME } from "@/lib/rbac";

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required").max(128),
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid credentials.",
        },
        { status: 400 }
      );
    }

    const { email, password } = parsed.data;
    const client = extractClientMetadata(request.headers);

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      await appendAuditLog({
        actorId: null,
        actorRole: "ANONYMOUS",
        action: "LOGIN_FAILED",
        targetType: "User",
        targetId: email,
        metadata: { reason: "UNKNOWN_EMAIL", ipAddress: client.ipAddress },
      });
      return NextResponse.json(
        { error: "INVALID_CREDENTIALS", message: "Invalid email or password." },
        { status: 401 }
      );
    }

    const now = new Date();
    if (user.lockedUntil && user.lockedUntil > now) {
      const remainingMinutes = Math.max(
        1,
        Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60000)
      );
      await appendAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "LOGIN_FAILED",
        targetType: "User",
        targetId: user.id,
        metadata: {
          reason: "ACCOUNT_LOCKED",
          lockedUntil: user.lockedUntil.toISOString(),
          ipAddress: client.ipAddress,
        },
      });
      return NextResponse.json(
        {
          error: "ACCOUNT_LOCKED",
          message: `Account is temporarily locked after repeated failed attempts. Try again in ${remainingMinutes} minute(s) or contact IT Operations.`,
          lockedUntil: user.lockedUntil.toISOString(),
        },
        { status: 423 }
      );
    }

    const passwordValid = await verifyPassword(user.passwordHash, password);
    if (!passwordValid) {
      const nextCount = user.failedLoginCount + 1;
      const shouldLock = nextCount >= MAX_FAILED_ATTEMPTS;
      const lockedUntil = shouldLock
        ? new Date(now.getTime() + LOCKOUT_MINUTES * 60 * 1000)
        : null;

      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLoginCount: nextCount,
          lockedUntil,
        },
      });

      await appendAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: shouldLock ? "ACCOUNT_LOCKED" : "LOGIN_FAILED",
        targetType: "User",
        targetId: user.id,
        metadata: {
          failedLoginCount: nextCount,
          lockedUntil: lockedUntil?.toISOString() ?? null,
          ipAddress: client.ipAddress,
        },
      });

      if (shouldLock) {
        return NextResponse.json(
          {
            error: "ACCOUNT_LOCKED",
            message: `Too many failed attempts. Your account has been locked for ${LOCKOUT_MINUTES} minutes.`,
            lockedUntil: lockedUntil?.toISOString(),
          },
          { status: 423 }
        );
      }

      const remaining = MAX_FAILED_ATTEMPTS - nextCount;
      return NextResponse.json(
        {
          error: "INVALID_CREDENTIALS",
          message: `Invalid email or password. ${remaining} attempt(s) remaining before lockout.`,
        },
        { status: 401 }
      );
    }

    // Password valid — reset lockout counters
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });

    const session = await createUserSession(user, client);
    const requiresMfa = isStaffRole(user.role) || user.mfaEnabled;
    const mfaSetupRequired = requiresMfa && !user.mfaSecretEnc;
    const redirectTo = session.mfaVerified ? ROLE_HOME[user.role] : "/mfa";

    await appendAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "LOGIN_SUCCESS",
      targetType: "Session",
      targetId: session.sessionId,
      metadata: {
        requiresMfa,
        mfaVerified: session.mfaVerified,
        ipAddress: client.ipAddress,
      },
    });

    const response = NextResponse.json({
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
      },
      requiresMfa: !session.mfaVerified,
      mfaSetupRequired,
      redirectTo,
    });

    attachSessionCookie(
      response,
      session.signedCookieValue,
      session.maxAgeSeconds,
      request
    );

    return response;
  } catch {
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Unable to process sign in." },
      { status: 500 }
    );
  }
}
