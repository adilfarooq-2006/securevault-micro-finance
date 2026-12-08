import { Suspense } from "react";
import { Role } from "@/generated/prisma/client";
import { ROLE_LABELS, requirePageSession } from "@/lib/rbac";
import { PortalShell } from "@/components/PortalShell";
import { PageLoader } from "@/components/PageLoader";
import { AuditorPortal } from "./AuditorPortal";

async function AuditorContent() {
  const { user } = await requirePageSession("/auditor", {
    allowedRoles: [Role.AUDITOR],
  });

  return (
    <PortalShell
      userName={user.fullName}
      userEmail={user.email}
      roleLabel={ROLE_LABELS[user.role]}
    >
      <AuditorPortal />
    </PortalShell>
  );
}

export default function AuditorPage() {
  return (
    <Suspense fallback={<PageLoader label="Loading compliance console..." />}>
      <AuditorContent />
    </Suspense>
  );
}
