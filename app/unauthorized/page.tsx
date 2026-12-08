import { Suspense } from "react";
import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { inspectPageSession } from "@/lib/session";
import { ROLE_HOME, ROLE_LABELS } from "@/lib/rbac";
import { PageLoader } from "@/components/PageLoader";

async function UnauthorizedContent() {
  const inspection = await inspectPageSession("/unauthorized");
  const isAuthed = inspection.status === "AUTHENTICATED";
  const backHref = isAuthed ? ROLE_HOME[inspection.user.role] : "/login";
  const roleLabel = isAuthed ? ROLE_LABELS[inspection.user.role] : null;

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <p className="text-xs font-semibold uppercase tracking-wider text-rose-600">
          403 · Access Restricted
        </p>
        <h1 className="mt-1.5 text-xl font-semibold text-slate-900">
          You don&apos;t have access to this portal
        </h1>
        <p className="mt-2 text-sm text-slate-500">
          {roleLabel
            ? `Your account is signed in as ${roleLabel}. This attempt has been recorded in the audit log.`
            : "You do not have permission to view this page."}
        </p>
        <div className="mt-6">
          <Link
            href={backHref}
            className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800"
          >
            {isAuthed ? "Return to my portal" : "Go to sign in"}
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function UnauthorizedPage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <UnauthorizedContent />
    </Suspense>
  );
}
