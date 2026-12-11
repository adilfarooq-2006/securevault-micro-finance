"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Eye, ShieldAlert, ShieldCheck, X } from "lucide-react";
import { StatusBadge } from "@/components/StatusBadge";
import { FieldError, fieldInputClass } from "@/components/FieldError";
import {
  extractFieldErrors,
  loanDecisionSchema,
  type FieldErrors,
} from "@/lib/validation";
import {
  VerificationProofModal,
  type LoanVerificationProof,
} from "@/components/VerificationProofModal";

interface OfficerLoan {
  id: string;
  customerProfileId: string;
  customerName: string;
  customerEmail: string;
  cnicLast4: string;
  requestedAmount: number;
  termMonths: number;
  purpose: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNotes: string | null;
  signatureStatus: "UNSIGNED" | "VALID" | "TAMPERED";
  createdAt: string;
}

interface DecryptedCustomer {
  id: string;
  userId: string;
  fullName: string;
  email: string;
  cnic: string;
  monthlyIncome: string;
  bankAccount: string;
  repaymentSummary: string;
  loanCount: number;
}

type Tab = "loans" | "customers";
type Filter = "ALL" | "PENDING" | "DECIDED";

function formatPkr(value: number | string) {
  const num = Number(value);
  return Number.isNaN(num) ? String(value) : `PKR ${num.toLocaleString("en-PK")}`;
}

export function OfficerPortal() {
  const [tab, setTab] = useState<Tab>("loans");
  const [filter, setFilter] = useState<Filter>("ALL");
  const [loans, setLoans] = useState<OfficerLoan[]>([]);
  const [customers, setCustomers] = useState<DecryptedCustomer[]>([]);
  const [customersLoaded, setCustomersLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Decision modal
  const [activeLoan, setActiveLoan] = useState<OfficerLoan | null>(null);
  const [decisionNotes, setDecisionNotes] = useState("");
  const [decisionErrors, setDecisionErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  // Per-loan verify results
  const [verifyingLoanId, setVerifyingLoanId] = useState<string | null>(null);
  const [verifyMap, setVerifyMap] = useState<
    Record<string, { valid: boolean; message: string }>
  >({});
  const [activeLoanProof, setActiveLoanProof] =
    useState<LoanVerificationProof | null>(null);

  const loadLoans = useCallback(async () => {
    try {
      const res = await fetch("/api/loans");
      if (!res.ok) {
        setError("Unable to load loan applications.");
        return;
      }
      const data = await res.json();
      setError(null);
      setLoans(data.loans ?? []);
    } catch {
      setError("Network error while loading loans.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadCustomers = useCallback(async () => {
    try {
      const res = await fetch("/api/customers");
      if (!res.ok) {
        setError("Unable to load customer records.");
        return;
      }
      const data = await res.json();
      setError(null);
      setCustomers(data.customers ?? []);
      setCustomersLoaded(true);
    } catch {
      setError("Network error while loading customer records.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      if (active) {
        await loadLoans();
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [loadLoans]);

  function handleTabChange(nextTab: Tab) {
    setTab(nextTab);
    if (nextTab === "customers" && !customersLoaded) {
      void loadCustomers();
    }
  }

  async function handleDecide(status: "APPROVED" | "REJECTED") {
    if (!activeLoan) return;
    setError(null);
    setToast(null);

    const parsed = loanDecisionSchema.safeParse({ status, decisionNotes });
    if (!parsed.success) {
      setDecisionErrors(extractFieldErrors(parsed.error));
      return;
    }

    setDecisionErrors({});
    setSubmitting(true);
    try {
      const res = await fetch(`/api/loans/${activeLoan.id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.fieldErrors) {
          setDecisionErrors(data.fieldErrors);
        } else {
          setError(data.message ?? "Unable to save decision.");
        }
        return;
      }
      setActiveLoan(null);
      setDecisionNotes("");
      setToast(
        `Loan ${status === "APPROVED" ? "approved" : "rejected"} and signed with Ed25519.`
      );
      await loadLoans();
    } catch {
      setError("Network error while submitting decision.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerify(loan: OfficerLoan) {
    setVerifyingLoanId(loan.id);
    try {
      const res = await fetch(`/api/loans/${loan.id}/verify`);
      const data = await res.json();
      setVerifyMap((prev) => ({
        ...prev,
        [loan.id]: {
          valid: Boolean(data.valid),
          message: data.valid ? "Signature valid" : "Tampering detected",
        },
      }));
      setActiveLoanProof({
        loanId: loan.id,
        customerName: loan.customerName,
        requestedAmount: loan.requestedAmount,
        ...data,
      });
    } catch {
      setError("Could not verify loan signature.");
    } finally {
      setVerifyingLoanId(null);
    }
  }

  const pendingCount = loans.filter((l) => l.status === "PENDING").length;
  const approvedCount = loans.filter((l) => l.status === "APPROVED").length;

  const visibleLoans = loans.filter((l) => {
    if (filter === "PENDING") return l.status === "PENDING";
    if (filter === "DECIDED") return l.status !== "PENDING";
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Loan Operations
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Review applications and issue digitally signed lending decisions.
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-slate-200/70 p-1 text-sm self-start">
          <button
            type="button"
            onClick={() => handleTabChange("loans")}
            className={`rounded-md px-3.5 py-1.5 font-medium transition cursor-pointer ${
              tab === "loans"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Loan Queue
          </button>
          <button
            type="button"
            onClick={() => handleTabChange("customers")}
            className={`rounded-md px-3.5 py-1.5 font-medium transition cursor-pointer ${
              tab === "customers"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Customer Records
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 sm:gap-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Pending review</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">
            {pendingCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Approved loans</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">
            {approvedCount}
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Total applications</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">
            {loans.length}
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {toast && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{toast}</span>
        </div>
      )}

      {tab === "loans" ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
            <span className="text-sm font-medium text-slate-800">
              Applications
            </span>
            <div className="flex gap-1 text-xs">
              {(["ALL", "PENDING", "DECIDED"] as Filter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  className={`rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
                    filter === f
                      ? "bg-slate-900 text-white"
                      : "text-slate-500 hover:bg-slate-100"
                  }`}
                >
                  {f === "ALL" ? "All" : f === "PENDING" ? "Pending" : "Decided"}
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="p-8 text-center text-sm text-slate-400">
              Loading loan queue...
            </div>
          ) : visibleLoans.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-400">
              No loan applications match this filter.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {visibleLoans.map((loan) => {
                const verifyInfo = verifyMap[loan.id];
                const isTampered =
                  verifyInfo?.valid === false ||
                  loan.signatureStatus === "TAMPERED";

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
                          {loan.status === "APPROVED"
                            ? "Approved"
                            : loan.status === "REJECTED"
                              ? "Rejected"
                              : "Pending"}
                        </StatusBadge>
                        {isTampered && (
                          <StatusBadge variant="danger">
                            <ShieldAlert className="h-3 w-3" />
                            Tampering detected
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
                      {loan.decisionNotes && (
                        <p className="text-xs text-slate-500">
                          Note: {loan.decisionNotes}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {loan.status === "PENDING" &&
                      loan.signatureStatus === "UNSIGNED" ? (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveLoan(loan);
                            setDecisionNotes("");
                            setDecisionErrors({});
                          }}
                          className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-slate-800 cursor-pointer"
                        >
                          Review &amp; decide
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={verifyingLoanId === loan.id}
                          onClick={() => handleVerify(loan)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                        >
                          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                          <span>
                            {verifyingLoanId === loan.id
                              ? "Verifying..."
                              : verifyInfo
                                ? verifyInfo.message
                                : "Verify signature"}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <Eye className="h-3.5 w-3.5 text-slate-400" />
              Decrypted PII views are logged to the compliance audit trail.
            </span>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Customer</th>
                  <th className="px-5 py-3">CNIC</th>
                  <th className="px-5 py-3">Monthly income</th>
                  <th className="px-5 py-3">Bank account</th>
                  <th className="px-5 py-3">Repayment history</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/50">
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-slate-900">{c.fullName}</p>
                      <p className="text-xs text-slate-400">{c.email}</p>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-700 whitespace-nowrap">
                      {c.cnic}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap text-slate-800">
                      {formatPkr(c.monthlyIncome)}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-600 whitespace-nowrap">
                      {c.bankAccount}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-600 max-w-xs">
                      {c.repaymentSummary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeLoan && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/40 px-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-lg">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Review Loan Application
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {activeLoan.customerName} ·{" "}
                  {formatPkr(activeLoan.requestedAmount)} ({activeLoan.termMonths}{" "}
                  months)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveLoan(null)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              {activeLoan.purpose}
            </p>

            <div className="mt-4">
              <label
                htmlFor="decision-notes"
                className="block text-xs font-medium text-slate-700 mb-1.5"
              >
                Decision note <span className="text-rose-500">*</span>{" "}
                (required · included in Ed25519 signature)
              </label>
              <textarea
                id="decision-notes"
                rows={3}
                required
                aria-required="true"
                aria-invalid={Boolean(decisionErrors.decisionNotes)}
                value={decisionNotes}
                onChange={(e) => {
                  setDecisionNotes(e.target.value);
                  setDecisionErrors({});
                }}
                placeholder="Brief underwriting rationale..."
                className={fieldInputClass(
                  Boolean(decisionErrors.decisionNotes),
                  "px-3 py-2"
                )}
              />
              <FieldError message={decisionErrors.decisionNotes} />
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDecide("REJECTED")}
                className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
              >
                Reject
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleDecide("APPROVED")}
                className="rounded-lg bg-black px-4 py-2 text-xs font-medium text-white hover:bg-black/80 disabled:opacity-50 cursor-pointer"
              >
                Approve &amp; sign
              </button>
            </div>
          </div>
        </div>
      )}

      {activeLoanProof && (
        <VerificationProofModal
          proof={activeLoanProof}
          onClose={() => setActiveLoanProof(null)}
        />
      )}
    </div>
  );
}
