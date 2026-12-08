import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { requireApiSession } from "@/lib/rbac";
import { appendAuditLog } from "@/lib/audit";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.IT_OPS],
  });
  if (!guard.ok) return guard.response;

  const { id } = await ctx.params;
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json(
      { error: "INVALID_ID", message: "Invalid user identifier." },
      { status: 400 }
    );
  }

  const target = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      email: true,
      role: true,
      failedLoginCount: true,
      lockedUntil: true,
    },
  });

  if (!target) {
    return NextResponse.json(
      { error: "NOT_FOUND", message: "User account not found." },
      { status: 404 }
    );
  }

  await prisma.user.update({
    where: { id: target.id },
    data: {
      failedLoginCount: 0,
      lockedUntil: null,
    },
  });

  await appendAuditLog({
    actorId: guard.user.id,
    actorRole: guard.user.role,
    action: "USER_UNLOCKED",
    targetType: "User",
    targetId: target.id,
    metadata: {
      unlockedEmail: target.email,
      ipAddress: guard.ipAddress,
      previousState: {
        failedLoginCount: target.failedLoginCount,
        lockedUntil: target.lockedUntil?.toISOString() ?? null,
      },
      updatedState: {
        failedLoginCount: 0,
        lockedUntil: null,
      },
    },
  });

  return NextResponse.json({
    ok: true,
    userId: target.id,
    message: `Account ${target.email} has been unlocked.`,
  });
}
