"use client";

import { CheckCircle2, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { StatusBadge } from "@/components/StatusBadge";

export interface FieldChangeDiff {
  field: string;
  previous: unknown;
  current: unknown;
}

export interface LoanVerificationProof {
  loanId: string;
  customerName?: string;
  requestedAmount?: number;
  valid: boolean;
  reason?: string;
  message: string;
  algorithm?: { hash: string; signature: string };
  publicKeyFingerprint?: string;
  canonicalPayload?: Record<string, unknown>;
  previousState?: Record<string, unknown> | null;
  currentState?: Record<string, unknown> | null;
  changedFields?: FieldChangeDiff[];
  storedHash?: string | null;
  recomputedHash?: string;
  hashMatch?: boolean;
  signatureBase64?: string | null;
  signatureValid?: boolean;
  durationMs?: number;
  verifiedAt?: string;
}

export function VerificationProofModal({
  proof,
  onClose,
}: {
  proof: LoanVerificationProof;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4 py-6">
      <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                proof.valid
                  ? "bg-emerald-50 text-emerald-600"
                  : "bg-rose-50 text-rose-600"
              }`}
            >
              {proof.valid ? (
                <ShieldCheck className="h-5 w-5" />
              ) : (
                <ShieldAlert className="h-5 w-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900">
                  {proof.valid
                    ? "Ed25519 Signature Verified"
                    : "Tampering Detected"}
                </h2>
                <StatusBadge variant={proof.valid ? "success" : "danger"}>
                  {proof.valid ? "Authentic" : "Integrity Failed"}
                </StatusBadge>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                {proof.customerName ? `${proof.customerName} · ` : ""}
                {proof.durationMs !== undefined
                  ? `Verified live in ${proof.durationMs} ms`
                  : proof.message}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tampering Diff: Original Signed State vs Current Database State */}
        {!proof.valid && proof.changedFields && proof.changedFields.length > 0 && (
          <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-rose-900">
                Detected Field Tampering (Signed Snapshot → Current DB)
              </span>
              <StatusBadge variant="danger">
                {proof.changedFields.length} field(s) altered
              </StatusBadge>
            </div>
            <div className="rounded-lg border border-rose-200 bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-rose-100 bg-rose-50/50 text-rose-700">
                  <tr>
                    <th className="px-3 py-2">Field</th>
                    <th className="px-3 py-2">Previous (Signed)</th>
                    <th className="px-3 py-2">Updated (Current DB)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rose-100">
                  {proof.changedFields.map((diff) => (
                    <tr key={diff.field}>
                      <td className="px-3 py-2 font-mono font-medium text-slate-800">
                        {diff.field}
                      </td>
                      <td className="px-3 py-2 font-mono text-emerald-700">
                        {String(diff.previous ?? "—")}
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold text-rose-700">
                        {String(diff.current ?? "—")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Step 1: Canonical Payload from Live DB Row */}
        {proof.canonicalPayload && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-700">
                1. Canonical Payload (reconstructed from live PostgreSQL row)
              </span>
              <span className="text-slate-400">Sorted JSON</span>
            </div>
            <pre className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs font-mono text-slate-700 overflow-x-auto leading-relaxed">
              {JSON.stringify(proof.canonicalPayload, null, 2)}
            </pre>
          </div>
        )}

        {/* Step 2: SHA-256 Digest Comparison */}
        {proof.recomputedHash && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">
                2. SHA-256 Payload Digest Check
              </span>
              <StatusBadge variant={proof.hashMatch ? "success" : "danger"}>
                {proof.hashMatch ? (
                  <>
                    <CheckCircle2 className="h-3 w-3" />
                    Hashes Match
                  </>
                ) : (
                  "Hash Mismatch"
                )}
              </StatusBadge>
            </div>

            <div className="space-y-1.5 text-xs">
              <div>
                <span className="text-slate-400 block">
                  Stored Hash (recorded when signed):
                </span>
                <code className="font-mono text-slate-800 break-all">
                  {proof.storedHash ?? "MISSING"}
                </code>
              </div>
              <div>
                <span className="text-slate-400 block">
                  Recomputed Hash (from current DB row):
                </span>
                <code
                  className={`font-mono break-all ${
                    proof.hashMatch
                      ? "text-emerald-700"
                      : "text-rose-700 font-semibold"
                  }`}
                >
                  {proof.recomputedHash}
                </code>
              </div>
            </div>
          </div>
        )}

        {/* Step 3: Ed25519 Asymmetric Signature Verification */}
        <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-700">
              3. Ed25519 Asymmetric Signature
            </span>
            <StatusBadge variant={proof.signatureValid ? "success" : "danger"}>
              {proof.signatureValid ? "Valid Signature" : "Invalid Signature"}
            </StatusBadge>
          </div>

          <div className="space-y-1.5 text-xs">
            {proof.publicKeyFingerprint && (
              <div>
                <span className="text-slate-400">
                  Server Public Key Fingerprint:{" "}
                </span>
                <code className="font-mono text-slate-800">
                  {proof.publicKeyFingerprint}
                </code>
              </div>
            )}
            <div>
              <span className="text-slate-400 block">
                Stored Ed25519 Signature (Base64):
              </span>
              <code className="font-mono text-slate-700 break-all">
                {proof.signatureBase64 ?? "MISSING"}
              </code>
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
