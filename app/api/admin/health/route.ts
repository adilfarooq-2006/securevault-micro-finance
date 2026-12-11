import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import { getActiveKeyVersion } from "@/lib/crypto";
import { getPublicKeyFingerprint } from "@/lib/integrity";
import { findTamperedLoans } from "@/lib/tamper-recovery";

export async function GET(request: NextRequest) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.IT_OPS],
  });
  if (!guard.ok) return guard.response;

  const t0 = performance.now();
  await prisma.$queryRaw`SELECT 1`;
  const dbLatencyMs = Math.round(performance.now() - t0);

  const now = new Date();
  const [activeSessions, lockedAccounts, totalUsers, totalAuditLogs, tamperedLoans] =
    await Promise.all([
      prisma.session.count({
        where: { revokedAt: null, expiresAt: { gt: now } },
      }),
      prisma.user.count({
        where: { lockedUntil: { gt: now } },
      }),
      prisma.user.count(),
      prisma.auditLog.count(),
      findTamperedLoans(),
    ]);

  return NextResponse.json({
    status: tamperedLoans.length > 0 ? "ALERT" : "HEALTHY",
    database: {
      connected: true,
      engine: "PostgreSQL 17",
      latencyMs: dbLatencyMs,
    },
    uptimeSeconds: Math.floor(process.uptime()),
    activeSessions,
    lockedAccounts,
    tamperedLoans: tamperedLoans.length,
    totalUsers,
    totalAuditLogs,
    crypto: {
      aesKeyVersion: getActiveKeyVersion(),
      ed25519Fingerprint: getPublicKeyFingerprint(),
    },
    checkedAt: now.toISOString(),
  });
}
