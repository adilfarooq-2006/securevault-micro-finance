import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";

export async function GET(request: NextRequest) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.AUDITOR],
  });
  if (!guard.ok) return guard.response;

  const { searchParams } = request.nextUrl;
  const actionFilter = searchParams.get("action")?.trim() || undefined;
  const rawLimit = Number(searchParams.get("limit") ?? "100");
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.trunc(rawLimit), 1), 250)
    : 100;

  const rows = await prisma.auditLog.findMany({
    where: actionFilter ? { action: actionFilter } : undefined,
    include: {
      actor: { select: { fullName: true, email: true } },
    },
    orderBy: { id: "desc" },
    take: limit,
  });

  const logs = rows.map((row) => ({
    id: row.id.toString(),
    actorId: row.actorId,
    actorName: row.actor?.fullName ?? (row.actorRole === "SYSTEM" ? "System" : "Anonymous"),
    actorEmail: row.actor?.email ?? null,
    actorRole: row.actorRole,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    metadataJson: row.metadataJson,
    prevLogHash: row.prevLogHash,
    currentLogHash: row.currentLogHash,
    signature: row.signature,
    signaturePrefix: row.signature.slice(0, 16),
    timestamp: row.timestamp.toISOString(),
  }));

  return NextResponse.json({ logs });
}
