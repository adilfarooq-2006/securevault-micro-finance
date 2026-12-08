import { Suspense } from "react";
import { Role } from "@/generated/prisma/client";
import { ROLE_LABELS, requirePageSession } from "@/lib/rbac";
import { PortalShell } from "@/components/PortalShell";
import { PageLoader } from "@/components/PageLoader";
import { AdminPortal } from "./AdminPortal";

async function AdminContent() {
  const { user } = await requirePageSession("/admin", {
    allowedRoles: [Role.IT_OPS],
  });

  return (
    <PortalShell
      userName={user.fullName}
      userEmail={user.email}
      roleLabel={ROLE_LABELS[user.role]}
    >
      <AdminPortal />
    </PortalShell>
  );
}

export default function AdminPage() {
  return (
    <Suspense fallback={<PageLoader label="Loading IT operations..." />}>
      <AdminContent />
    </Suspense>
  );
}
