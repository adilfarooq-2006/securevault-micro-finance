"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, LogOut, ShieldCheck, Smartphone } from "lucide-react";
import { FieldError, fieldInputClass } from "@/components/FieldError";
import {
  extractFieldErrors,
  mfaVerifySchema,
  type FieldErrors,
} from "@/lib/validation";

interface MfaClientProps {
  userName: string;
  userEmail: string;
  roleLabel: string;
  alreadyConfigured: boolean;
}

export function MfaClient({
  userName,
  userEmail,
  roleLabel,
  alreadyConfigured,
}: MfaClientProps) {
  const router = useRouter();
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState<string | null>(null);
  const [manualKey, setManualKey] = useState<string | null>(null);
  const [showManualKey, setShowManualKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [setupLoading, setSetupLoading] = useState(!alreadyConfigured);

  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  useEffect(() => {
    if (alreadyConfigured) return;

    let cancelled = false;
    async function initSetup() {
      try {
        const res = await fetch("/api/auth/mfa/setup", { method: "POST" });
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data.message ?? "Unable to generate authenticator QR code.");
          return;
        }
        setQrCodeDataUrl(data.qrCodeDataUrl);
        setManualKey(data.manualKey);
      } catch {
        if (!cancelled) {
          setError("Could not reach the server to set up MFA.");
        }
      } finally {
        if (!cancelled) setSetupLoading(false);
      }
    }

    initSetup();
    return () => {
      cancelled = true;
    };
  }, [alreadyConfigured]);

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const parsed = mfaVerifySchema.safeParse({ code });
    if (!parsed.success) {
      setFieldErrors(extractFieldErrors(parsed.error));
      return;
    }

    setFieldErrors({});
    setVerifying(true);
    try {
      const res = await fetch("/api/auth/mfa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.fieldErrors) {
          setFieldErrors(data.fieldErrors);
        } else {
          setError(data.message ?? "Invalid 6-digit code.");
        }
        return;
      }
      router.push(data.redirectTo || "/");
      router.refresh();
    } catch {
      setError("Network error while verifying code.");
    } finally {
      setVerifying(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  async function handleCopyKey() {
    if (!manualKey) return;
    await navigator.clipboard.writeText(manualKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-white">
            <Smartphone className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            {alreadyConfigured
              ? "Two-step verification"
              : "Set up authenticator app"}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {userName} · {roleLabel}
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 shadow-xs">
          {error && (
            <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
              {error}
            </div>
          )}

          {!alreadyConfigured && (
            <div className="mb-6 text-center">
              <p className="text-sm text-slate-600 mb-4">
                Scan this QR code with Google Authenticator, Aegis, or Authy,
                then enter the 6-digit code below.
              </p>

              {setupLoading ? (
                <div className="mx-auto flex h-52 w-52 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-400">
                  Generating QR code...
                </div>
              ) : qrCodeDataUrl ? (
                <div className="inline-block rounded-xl border border-slate-200 bg-white p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrCodeDataUrl}
                    alt={`TOTP QR code for ${userEmail}`}
                    className="h-48 w-48"
                  />
                </div>
              ) : null}

              {manualKey && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => setShowManualKey((v) => !v)}
                    className="text-xs font-medium text-slate-500 underline underline-offset-2 hover:text-slate-800 cursor-pointer"
                  >
                    {showManualKey
                      ? "Hide setup key"
                      : "Can't scan? Enter setup key manually"}
                  </button>

                  {showManualKey && (
                    <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                      <code className="text-xs font-mono text-slate-800 break-all">
                        {manualKey}
                      </code>
                      <button
                        type="button"
                        onClick={handleCopyKey}
                        className="shrink-0 rounded-md p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900 cursor-pointer"
                        title="Copy setup key"
                      >
                        {copied ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {alreadyConfigured && (
            <p className="mb-4 text-sm text-slate-600 text-center">
              Enter the 6-digit code from your authenticator app to start your
              8-hour shift session.
            </p>
          )}

          <form onSubmit={handleVerify} noValidate className="space-y-4">
            <div>
              <label
                htmlFor="totp-code"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                6-digit verification code
              </label>
              <input
                id="totp-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, "").slice(0, 6));
                  setFieldErrors({});
                }}
                placeholder="000000"
                className={fieldInputClass(
                  Boolean(fieldErrors.code),
                  "px-4 py-2.5 text-center font-mono text-lg tracking-[0.35em] placeholder:text-slate-300"
                )}
              />
              <FieldError message={fieldErrors.code} />
            </div>

            <button
              type="submit"
              disabled={verifying}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>{verifying ? "Verifying..." : "Verify & continue"}</span>
            </button>
          </form>

          <div className="mt-5 border-t border-slate-100 pt-4 text-center">
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign out and use another account</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
