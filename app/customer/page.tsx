import { Suspense } from "react";
import { Role } from "@/generated/prisma/client";
import { ROLE_LABELS, requirePageSession } from "@/lib/rbac";
import { PortalShell } from "@/components/PortalShell";
import { PageLoader } from "@/components/PageLoader";
import { CustomerPortal } from "./CustomerPortal";

async function CustomerContent() {
  const { user } = await requirePageSession("/customer", {
    allowedRoles: [Role.CUSTOMER],
  });

  return (
    <PortalShell
      userName={user.fullName}
      userEmail={user.email}
      roleLabel={ROLE_LABELS[user.role]}
    >
      <CustomerPortal userId={user.id} userName={user.fullName} />
    </PortalShell>
  );
}

export default function CustomerPage() {
  return (
    <Suspense fallback={<PageLoader label="Loading your account..." />}>
      <CustomerContent />
    </Suspense>
  );
}
