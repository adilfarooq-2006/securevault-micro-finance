"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CheckCircle2, Lock, Plus, ShieldCheck } from "lucide-react";
import { StatusBadge } from "@/components/StatusBadge";

interface CustomerLoan {
  id: string;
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

interface CustomerProfileData {
  id: string;
  userId: string;
  cnic: string;
  monthlyIncome: string;
  bankAccount: string;
  repaymentSummary: string;
  updatedAt: string;
}

type Tab = "loans" | "profile";

function formatPkr(amount: number | string) {
  const num = Number(amount);
  if (Number.isNaN(num)) return String(amount);
  return `PKR ${num.toLocaleString("en-PK")}`;
}

export function CustomerPortal({
  userId,
  userName,
}: {
  userId: string;
  userName: string;
}) {
  const [tab, setTab] = useState<Tab>("loans");
  const [loans, setLoans] = useState<CustomerLoan[]>([]);
  const [profile, setProfile] = useState<CustomerProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Loan application state
  const [showApplyForm, setShowApplyForm] = useState(false);
  const [requestedAmount, setRequestedAmount] = useState("");
  const [termMonths, setTermMonths] = useState("12");
  const [purpose, setPurpose] = useState("");
  const [applying, setApplying] = useState(false);
  const [loanToast, setLoanToast] = useState<string | null>(null);

  // Profile edit state
  const [cnic, setCnic] = useState("");
  const [monthlyIncome, setMonthlyIncome] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [repaymentSummary, setRepaymentSummary] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileToast, setProfileToast] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [loansRes, profileRes] = await Promise.all([
        fetch("/api/loans"),
        fetch(`/api/customers/${userId}`),
      ]);

      if (!loansRes.ok || !profileRes.ok) {
        setError("Unable to load your account information.");
        return;
      }

      const loansJson = await loansRes.json();
      const profileJson = await profileRes.json();

      setError(null);
      setLoans(loansJson.loans ?? []);
      if (profileJson.customer) {
        const c = profileJson.customer as CustomerProfileData;
        setProfile(c);
        setCnic(c.cnic);
        setMonthlyIncome(c.monthlyIncome);
        setBankAccount(c.bankAccount);
        setRepaymentSummary(c.repaymentSummary);
      }
    } catch {
      setError("Network error while loading your portal.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    let active = true;
    async function init() {
      if (active) {
        await loadData();
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [loadData]);

  async function handleApplyLoan(e: FormEvent) {
    e.preventDefault();
    setApplying(true);
    setError(null);
    setLoanToast(null);
    try {
      const res = await fetch("/api/loans", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestedAmount: Number(requestedAmount),
          termMonths: Number(termMonths),
          purpose,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Could not submit loan application.");
        return;
      }
      setRequestedAmount("");
      setTermMonths("12");
      setPurpose("");
      setShowApplyForm(false);
      setLoanToast("Loan application submitted for review.");
      await loadData();
    } catch {
      setError("Network error submitting application.");
    } finally {
      setApplying(false);
    }
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setError(null);
    setProfileToast(null);
    try {
      const res = await fetch(`/api/customers/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cnic,
          monthlyIncome: Number(monthlyIncome),
          bankAccount,
          repaymentSummary,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Could not update profile.");
        return;
      }
      setProfileToast("Financial profile re-encrypted and saved.");
      await loadData();
    } catch {
      setError("Network error updating profile.");
    } finally {
      setSavingProfile(false);
    }
  }

  const firstName = userName.split(" ")[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Welcome back, {firstName}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage your micro-finance loans and encrypted personal details.
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-slate-200/70 p-1 text-sm self-start">
          <button
            type="button"
            onClick={() => setTab("loans")}
            className={`rounded-md px-3.5 py-1.5 font-medium transition cursor-pointer ${
              tab === "loans"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            My Loans
          </button>
          <button
            type="button"
            onClick={() => setTab("profile")}
            className={`rounded-md px-3.5 py-1.5 font-medium transition cursor-pointer ${
              tab === "profile"
                ? "bg-white text-slate-900 shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Financial Profile
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
          Loading your details...
        </div>
      ) : tab === "loans" ? (
        <div className="space-y-5">
          {loanToast && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>{loanToast}</span>
            </div>
          )}

          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-slate-700">
              Applications ({loans.length})
            </h2>
            <button
              type="button"
              onClick={() => setShowApplyForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-slate-800 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{showApplyForm ? "Close form" : "Apply for a loan"}</span>
            </button>
          </div>

          {showApplyForm && (
            <form
              onSubmit={handleApplyLoan}
              className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-4"
            >
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  New Loan Application
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  A loan officer will review your request and issue a digitally
                  signed decision.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Requested amount (PKR)
                  </label>
                  <input
                    type="number"
                    required
                    min={5000}
                    max={1000000}
                    step={1000}
                    value={requestedAmount}
                    onChange={(e) => setRequestedAmount(e.target.value)}
                    placeholder="50000"
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Repayment term (months)
                  </label>
                  <select
                    value={termMonths}
                    onChange={(e) => setTermMonths(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                  >
                    <option value="6">6 months</option>
                    <option value="12">12 months</option>
                    <option value="18">18 months</option>
                    <option value="24">24 months</option>
                    <option value="36">36 months</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Purpose of loan
                </label>
                <input
                  type="text"
                  required
                  minLength={5}
                  maxLength={240}
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="e.g. Equipment upgrade or working capital"
                  className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowApplyForm(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={applying}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  {applying ? "Submitting..." : "Submit application"}
                </button>
              </div>
            </form>
          )}

          {loans.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <p className="text-sm font-medium text-slate-700">
                No loan applications yet
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Click &ldquo;Apply for a loan&rdquo; to submit your first request.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {loans.map((loan) => (
                <div
                  key={loan.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-lg font-semibold text-slate-900">
                          {formatPkr(loan.requestedAmount)}
                        </span>
                        <span className="text-xs text-slate-400">
                          · {loan.termMonths} months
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
                              : "Pending review"}
                        </StatusBadge>
                      </div>
                      <p className="mt-1.5 text-sm text-slate-600">
                        {loan.purpose}
                      </p>
                      {loan.decisionNotes && (
                        <p className="mt-2 text-xs text-slate-500">
                          Officer note: {loan.decisionNotes}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col items-start sm:items-end gap-1 text-xs text-slate-400 shrink-0">
                      <span>
                        Applied{" "}
                        {new Date(loan.createdAt).toLocaleDateString("en-GB", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}
                      </span>
                      {loan.status !== "PENDING" && (
                        <span
                          className={`inline-flex items-center gap-1 ${
                            loan.signatureStatus === "VALID"
                              ? "text-emerald-600"
                              : "text-rose-600 font-medium"
                          }`}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {loan.signatureStatus === "VALID"
                            ? "Signed decision"
                            : "Signature invalid"}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="mb-5">
            <h2 className="text-base font-semibold text-slate-900">
              Personal &amp; Financial Profile
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Keep your identification and payout details up to date for faster
              loan approvals.
            </p>
          </div>

          {profileToast && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>{profileToast}</span>
            </div>
          )}

          {profile && (
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    CNIC / National ID
                  </label>
                  <input
                    type="text"
                    required
                    value={cnic}
                    onChange={(e) => setCnic(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Monthly income (PKR)
                  </label>
                  <input
                    type="number"
                    required
                    min={1000}
                    value={monthlyIncome}
                    onChange={(e) => setMonthlyIncome(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Bank account / IBAN
                </label>
                <input
                  type="text"
                  required
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3.5 py-2 font-mono text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Repayment history / notes
                </label>
                <input
                  type="text"
                  required
                  value={repaymentSummary}
                  onChange={(e) => setRepaymentSummary(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t border-slate-100">
                <p className="flex items-center gap-1.5 text-xs text-slate-400">
                  <Lock className="h-3.5 w-3.5" />
                  <span>Encrypted at rest with AES-256-GCM (fresh IV per save)</span>
                </p>
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer self-start sm:self-auto"
                >
                  {savingProfile ? "Saving..." : "Save changes"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
