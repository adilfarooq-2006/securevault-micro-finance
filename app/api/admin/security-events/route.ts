import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import { findTamperedLoans } from "@/lib/tamper-recovery";

const SECURITY_ACTIONS = [
  "LOGIN_FAILED",
  "ACCOUNT_LOCKED",
  "ACCESS_DENIED",
  "TAMPER_ALERT",
  "VIEWED_TAMPER_ALERT",
  "TAMPER_RESOLVED",
  "MFA_FAILED",
  "USER_UNLOCKED",
];

function sanitizeSecurityMetadata(rawJson: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    // Strictly allow only operational security fields (never customer financial PII)
    const allowedKeys = [
      "reason",
      "path",
      "ipAddress",
      "failedLoginCount",
      "lockedUntil",
      "requiredRoles",
      "sourceAuditLogId",
      "restoredFields",
    ];
    const clean: Record<string, unknown> = {};
    for (const key of allowedKeys) {
      if (parsed[key] !== undefined) {
        clean[key] = parsed[key];
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export async function GET(request: NextRequest) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.IT_OPS],
  });
  if (!guard.ok) return guard.response;

  const [rows, users, tamperedLoans] = await Promise.all([
    prisma.auditLog.findMany({
      where: { action: { in: SECURITY_ACTIONS } },
      include: {
        actor: { select: { email: true, fullName: true } },
      },
      orderBy: { id: "desc" },
      take: 100,
    }),
    prisma.user.findMany({
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        mfaEnabled: true,
        mfaSecretEnc: true,
        failedLoginCount: true,
        lockedUntil: true,
        createdAt: true,
      },
      orderBy: [{ lockedUntil: "desc" }, { createdAt: "asc" }],
    }),
    findTamperedLoans(),
  ]);

  const now = new Date();

  return NextResponse.json({
    tamperedLoans,
    events: rows.map((row) => ({
      id: row.id.toString(),
      actorRole: row.actorRole,
      actorEmail: row.actor?.email ?? null,
      action: row.action,
      targetType: row.targetType,
      targetId: row.targetId,
      metadata: sanitizeSecurityMetadata(row.metadataJson),
      timestamp: row.timestamp.toISOString(),
    })),
    users: users.map((u) => ({
      id: u.id,
      email: u.email,
      fullName: u.fullName,
      role: u.role,
      mfaEnabled: u.mfaEnabled,
      mfaConfigured: Boolean(u.mfaSecretEnc),
      failedLoginCount: u.failedLoginCount,
      lockedUntil: u.lockedUntil?.toISOString() ?? null,
      isLocked: Boolean(u.lockedUntil && u.lockedUntil > now),
      createdAt: u.createdAt.toISOString(),
    })),
  });
}
