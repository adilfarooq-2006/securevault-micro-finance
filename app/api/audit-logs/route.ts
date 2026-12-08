import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import { auditLogQuerySchema, extractFieldErrors } from "@/lib/validation";

export async function GET(request: NextRequest) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.AUDITOR],
  });
  if (!guard.ok) return guard.response;

  const { searchParams } = request.nextUrl;
  const parsed = auditLogQuerySchema.safeParse({
    action: searchParams.get("action") || undefined,
    limit: searchParams.get("limit") ?? undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid query parameters.",
        fieldErrors: extractFieldErrors(parsed.error),
      },
      { status: 400 }
    );
  }

  const actionFilter = parsed.data.action || undefined;
  const limit = parsed.data.limit;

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
