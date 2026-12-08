import { Suspense } from "react";
import { redirect } from "next/navigation";
import { inspectPageSession } from "@/lib/session";
import { ROLE_HOME } from "@/lib/rbac";
import { PageLoader } from "@/components/PageLoader";
import { LoginClient } from "./LoginClient";

async function LoginGate({
  searchParamsPromise,
}: {
  searchParamsPromise: Promise<{ alert?: string }>;
}) {
  const [inspection, params] = await Promise.all([
    inspectPageSession("/login"),
    searchParamsPromise,
  ]);

  if (inspection.status === "AUTHENTICATED") {
    if (!inspection.session.mfaVerified) {
      redirect("/mfa");
    }
    redirect(ROLE_HOME[inspection.user.role]);
  }

  return <LoginClient initialAlert={params.alert ?? null} />;
}

export default function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ alert?: string }>;
}) {
  return (
    <Suspense fallback={<PageLoader label="Opening sign in..." />}>
      <LoginGate searchParamsPromise={searchParams} />
    </Suspense>
  );
}
