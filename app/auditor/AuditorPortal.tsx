"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  CheckCircle2,
  Eye,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { StatusBadge } from "@/components/StatusBadge";

interface AuditLoan {
  id: string;
  customerName: string;
  cnicLast4: string;
  requestedAmount: number;
  termMonths: number;
  purpose: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  decidedByName: string | null;
  decidedAt: string | null;
  signatureStatus: "UNSIGNED" | "VALID" | "TAMPERED";
}

interface AuditEntry {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  metadataJson: string;
  currentLogHash: string;
  signaturePrefix: string;
  timestamp: string;
}

interface AuditorCustomer {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  cnic: string;
  monthlyIncome: string;
  bankAccount: string;
  repaymentSummary: string;
  loanCount: number;
  masked: boolean;
}

interface ChainCheckResult {
  valid: boolean;
  totalChecked: number;
  brokenAtId?: string;
  reason?: string;
  verifiedAt: string;
}

type Tab = "loans" | "logs" | "customers";

function formatPkr(val: number | string) {
  const n = Number(val);
  return Number.isNaN(n) ? String(val) : `PKR ${n.toLocaleString("en-PK")}`;
}

export function AuditorPortal() {
  const [tab, setTab] = useState<Tab>("loans");
  const [loans, setLoans] = useState<AuditLoan[]>([]);
  const [logs, setLogs] = useState<AuditEntry[]>([]);
  const [customers, setCustomers] = useState<AuditorCustomer[]>([]);
  const [actionFilter, setActionFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Chain verification state
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [chainResult, setChainResult] = useState<ChainCheckResult | null>(null);

  // Loan signature verify state
  const [loanVerifyMap, setLoanVerifyMap] = useState<
    Record<string, { valid: boolean; message: string }>
  >({});

  // Justified unmask modal
  const [unmaskTarget, setUnmaskTarget] = useState<AuditorCustomer | null>(
    null
  );
  const [unmaskReason, setUnmaskReason] = useState("");
  const [unmasking, setUnmasking] = useState(false);

  const loadAll = useCallback(async (action?: string) => {
    try {
      const logUrl = action
        ? `/api/audit-logs?action=${encodeURIComponent(action)}`
        : "/api/audit-logs";

      const [loansRes, logsRes, custRes] = await Promise.all([
        fetch("/api/loans"),
        fetch(logUrl),
        fetch("/api/customers"),
      ]);

      if (!loansRes.ok || !logsRes.ok || !custRes.ok) {
        setError("Unable to load compliance records.");
        return;
      }

      const [loansJson, logsJson, custJson] = await Promise.all([
        loansRes.json(),
        logsRes.json(),
        custRes.json(),
      ]);

      setError(null);
      setLoans(loansJson.loans ?? []);
      setLogs(logsJson.logs ?? []);
      setCustomers(custJson.customers ?? []);
    } catch {
      setError("Network error while loading compliance console.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      if (active) {
        await loadAll();
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [loadAll]);

  async function handleVerifyChain() {
    setVerifyingChain(true);
    setError(null);
    try {
      const res = await fetch("/api/audit-logs/verify-chain");
      const data = await res.json();
      setChainResult(data);
    } catch {
      setError("Unable to run audit chain verification.");
    } finally {
      setVerifyingChain(false);
    }
  }

  async function handleVerifyLoan(loanId: string) {
    setError(null);
    try {
      const res = await fetch(`/api/loans/${loanId}/verify`);
      const data = await res.json();
      setLoanVerifyMap((prev) => ({
        ...prev,
        [loanId]: {
          valid: Boolean(data.valid),
          message: data.valid
            ? "Ed25519 signature verified"
            : "TAMPERING DETECTED",
        },
      }));
      // Refresh logs so any newly written TAMPER_ALERT appears immediately
      const logsRes = await fetch(
        actionFilter
          ? `/api/audit-logs?action=${encodeURIComponent(actionFilter)}`
          : "/api/audit-logs"
      );
      if (logsRes.ok) {
        const logsJson = await logsRes.json();
        setLogs(logsJson.logs ?? []);
      }
    } catch {
      setError("Could not verify loan signature.");
    }
  }

  async function handleFilterChange(nextAction: string) {
    setActionFilter(nextAction);
    const url = nextAction
      ? `/api/audit-logs?action=${encodeURIComponent(nextAction)}`
      : "/api/audit-logs";
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      setLogs(data.logs ?? []);
    }
  }

  async function handleUnmaskSubmit(e: FormEvent) {
    e.preventDefault();
    if (!unmaskTarget) return;
    setUnmasking(true);
    setError(null);
    try {
      const res = await fetch(`/api/customers/${unmaskTarget.id}/unmask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: unmaskReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Unable to unmask record.");
        return;
      }
      setCustomers((prev) =>
        prev.map((c) =>
          c.id === unmaskTarget.id ? { ...c, ...data.customer, masked: false } : c
        )
      );
      setUnmaskTarget(null);
      setUnmaskReason("");
      // Refresh logs to reflect AUDITOR_PII_UNMASKED
      const logsRes = await fetch("/api/audit-logs");
      if (logsRes.ok) {
        const logsJson = await logsRes.json();
        setLogs(logsJson.logs ?? []);
      }
    } catch {
      setError("Network error while unmasking record.");
    } finally {
      setUnmasking(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Compliance &amp; Audit
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Read-only cryptographic verification of loan decisions and audit
            history.
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-slate-200/70 p-1 text-sm self-start">
          <button
            type="button"
            onClick={() => setTab("loans")}
            className={`rounded-md px-3 py-1.5 font-medium transition cursor-pointer ${
              tab === "loans"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Loan Integrity
          </button>
          <button
            type="button"
            onClick={() => setTab("logs")}
            className={`rounded-md px-3 py-1.5 font-medium transition cursor-pointer ${
              tab === "logs"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Audit Trail
          </button>
          <button
            type="button"
            onClick={() => setTab("customers")}
            className={`rounded-md px-3 py-1.5 font-medium transition cursor-pointer ${
              tab === "customers"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Customers
          </button>
        </div>
      </div>

      {/* Audit Chain Integrity Hero Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
              chainResult === null
                ? "bg-slate-100 text-slate-700"
                : chainResult.valid
                  ? "bg-emerald-50 text-emerald-600"
                  : "bg-rose-50 text-rose-600"
            }`}
          >
            {chainResult?.valid === false ? (
              <ShieldAlert className="h-5 w-5" />
            ) : (
              <ShieldCheck className="h-5 w-5" />
            )}
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">
              Audit Log Hash Chain
            </p>
            {chainResult === null ? (
              <p className="text-xs text-slate-500 mt-0.5">
                Verify every SHA-256 link and Ed25519 signature from entry #1 to
                latest.
              </p>
            ) : chainResult.valid ? (
              <p className="text-xs text-emerald-700 mt-0.5 flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Chain intact — all {chainResult.totalChecked} signed entries
                verified.
              </p>
            ) : (
              <p className="text-xs font-medium text-rose-700 mt-0.5">
                Integrity failure at entry #{chainResult.brokenAtId}:{" "}
                {chainResult.reason}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={handleVerifyChain}
          disabled={verifyingChain}
          className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition hover:bg-slate-800 disabled:opacity-50 cursor-pointer shrink-0 self-start sm:self-auto"
        >
          {verifyingChain ? "Verifying chain..." : "Verify audit chain"}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
          Loading compliance records...
        </div>
      ) : tab === "loans" ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-xs divide-y divide-slate-100">
          {loans.map((loan) => {
            const check = loanVerifyMap[loan.id];
            const isTampered =
              check?.valid === false || loan.signatureStatus === "TAMPERED";

            return (
              <div
                key={loan.id}
                className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-slate-900">
                      {loan.customerName}
                    </span>
                    <span className="text-xs text-slate-400">
                      CNIC ****-{loan.cnicLast4}
                    </span>
                    <StatusBadge
                      variant={
                        loan.status === "APPROVED"
                          ? "success"
                          : loan.status === "REJECTED"
                            ? "danger"
                            : "warning"
                      }
                    >
                      {loan.status}
                    </StatusBadge>
                    {isTampered && (
                      <StatusBadge variant="danger">
                        <ShieldAlert className="h-3 w-3" />
                        Tampering detected
                      </StatusBadge>
                    )}
                    {check?.valid === true && (
                      <StatusBadge variant="success">
                        <ShieldCheck className="h-3 w-3" />
                        Verified (Ed25519)
                      </StatusBadge>
                    )}
                  </div>
                  <p className="text-sm text-slate-700">
                    <span className="font-semibold">
                      {formatPkr(loan.requestedAmount)}
                    </span>{" "}
                    <span className="text-slate-400">
                      ({loan.termMonths} mo)
                    </span>{" "}
                    — {loan.purpose}
                  </p>
                  <p className="text-xs text-slate-400">
                    {loan.decidedByName
                      ? `Decided by ${loan.decidedByName}`
                      : "Awaiting officer decision"}
                  </p>
                </div>

                {loan.status !== "PENDING" && (
                  <button
                    type="button"
                    onClick={() => handleVerifyLoan(loan.id)}
                    className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition cursor-pointer shrink-0 self-start sm:self-auto ${
                      isTampered
                        ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    Verify integrity
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : tab === "logs" ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
            <span className="text-sm font-medium text-slate-800">
              Append-Only Trail ({logs.length})
            </span>
            <select
              value={actionFilter}
              onChange={(e) => handleFilterChange(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 focus:border-slate-900 focus:outline-none"
            >
              <option value="">All events</option>
              <option value="TAMPER_ALERT">TAMPER_ALERT</option>
              <option value="ACCESS_DENIED">ACCESS_DENIED</option>
              <option value="LOAN_APPROVED">LOAN_APPROVED</option>
              <option value="LOAN_REJECTED">LOAN_REJECTED</option>
              <option value="PII_LIST_ACCESSED">PII_LIST_ACCESSED</option>
              <option value="AUDITOR_PII_UNMASKED">AUDITOR_PII_UNMASKED</option>
              <option value="LOGIN_SUCCESS">LOGIN_SUCCESS</option>
              <option value="LOGIN_FAILED">LOGIN_FAILED</option>
              <option value="ACCOUNT_LOCKED">ACCOUNT_LOCKED</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-4 py-3">#</th>
                  <th className="px-4 py-3">Time</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Target</th>
                  <th className="px-4 py-3">Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {logs.map((entry) => {
                  const isAlert =
                    entry.action === "TAMPER_ALERT" ||
                    entry.action === "ACCESS_DENIED" ||
                    entry.action === "ACCOUNT_LOCKED";
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/50">
                      <td className="px-4 py-3 font-mono text-slate-400">
                        {entry.id}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-500">
                        {new Date(entry.timestamp).toLocaleString("en-GB", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-medium text-slate-800">
                          {entry.actorName}
                        </span>
                        <span className="ml-1.5 text-slate-400">
                          {entry.actorRole}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge variant={isAlert ? "danger" : "neutral"}>
                          {entry.action}
                        </StatusBadge>
                      </td>
                      <td className="px-4 py-3 text-slate-600 max-w-44 truncate">
                        {entry.targetType} · {entry.targetId.slice(0, 12)}
                      </td>
                      <td
                        className="px-4 py-3 font-mono text-slate-400"
                        title={entry.currentLogHash}
                      >
                        {entry.currentLogHash.slice(0, 10)}…
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-5 py-3">Customer</th>
                <th className="px-5 py-3">CNIC</th>
                <th className="px-5 py-3">Monthly income</th>
                <th className="px-5 py-3">Bank account</th>
                <th className="px-5 py-3 text-right">Access</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.map((c) => (
                <tr key={c.id}>
                  <td className="px-5 py-3.5">
                    <p className="font-medium text-slate-900">{c.fullName}</p>
                    <p className="text-xs text-slate-400">{c.email}</p>
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-slate-700">
                    {c.cnic}
                  </td>
                  <td className="px-5 py-3.5 text-slate-700">
                    {c.masked ? c.monthlyIncome : formatPkr(c.monthlyIncome)}
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-slate-600">
                    {c.bankAccount}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    {c.masked ? (
                      <button
                        type="button"
                        onClick={() => {
                          setUnmaskTarget(c);
                          setUnmaskReason("");
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Unmask</span>
                      </button>
                    ) : (
                      <StatusBadge variant="info">Logged view</StatusBadge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {unmaskTarget && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 px-4">
          <form
            onSubmit={handleUnmaskSubmit}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-lg space-y-4"
          >
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Audited PII Inspection
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Viewing full details for {unmaskTarget.fullName} will be
                  permanently logged in the audit chain.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUnmaskTarget(null)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Compliance justification (min 10 characters)
              </label>
              <textarea
                rows={3}
                required
                minLength={10}
                value={unmaskReason}
                onChange={(e) => setUnmaskReason(e.target.value)}
                placeholder="e.g. Quarterly regulatory spot-check on approved loan #..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setUnmaskTarget(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={unmasking || unmaskReason.trim().length < 10}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {unmasking ? "Logging & unmasking..." : "Confirm & view"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
