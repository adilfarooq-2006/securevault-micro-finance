"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Lock, ShieldCheck } from "lucide-react";
import { FieldError, fieldInputClass } from "@/components/FieldError";
import {
  extractFieldErrors,
  loginSchema,
  registerSchema,
  type FieldErrors,
} from "@/lib/validation";

type Mode = "login" | "register";

export function LoginClient({
  initialAlert,
}: {
  initialAlert: string | null;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("login");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  // Sign-in fields
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  // Registration fields
  const [fullName, setFullName] = useState("");
  const [cnic, setCnic] = useState("");
  const [monthlyIncome, setMonthlyIncome] = useState("");
  const [bankAccount, setBankAccount] = useState("");

  function clearFieldError(name: string) {
    setFieldErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setFieldErrors(extractFieldErrors(parsed.error));
      return;
    }

    setFieldErrors({});
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.fieldErrors) {
          setFieldErrors(data.fieldErrors);
        } else {
          setError(data.message ?? "Unable to sign in.");
        }
        return;
      }
      router.push(data.redirectTo || "/");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const parsed = registerSchema.safeParse({
      fullName,
      email,
      password,
      cnic,
      monthlyIncome,
      bankAccount,
    });
    if (!parsed.success) {
      setFieldErrors(extractFieldErrors(parsed.error));
      return;
    }

    setFieldErrors({});
    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.data),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.fieldErrors) {
          setFieldErrors(data.fieldErrors);
        } else {
          setError(data.message ?? "Unable to create account.");
        }
        return;
      }
      router.push(data.redirectTo || "/customer");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 text-white shadow-xs">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">
            SecureVault
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Micro-Finance Customer &amp; Operations Portal
          </p>
        </div>

        {initialAlert === "tampered" && (
          <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <div>
              <p className="font-medium">Session integrity check failed</p>
              <p className="mt-0.5 text-xs text-rose-700">
                Your session cookie was modified and has been cleared. This
                event was recorded in the security audit log.
              </p>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 shadow-xs">
          <div className="mb-6 grid grid-cols-2 rounded-lg bg-slate-100 p-1 text-sm">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
                setFieldErrors({});
              }}
              className={`rounded-md py-1.5 font-medium transition cursor-pointer ${
                mode === "login"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("register");
                setError(null);
                setFieldErrors({});
              }}
              className={`rounded-md py-1.5 font-medium transition cursor-pointer ${
                mode === "register"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-500 hover:text-slate-800"
              }`}
            >
              New customer
            </button>
          </div>

          {error && (
            <div className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
              {error}
            </div>
          )}

          {mode === "login" ? (
            <form onSubmit={handleLogin} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Email address
                </label>
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    clearFieldError("email");
                  }}
                  placeholder="name@securevault.local"
                  className={fieldInputClass(
                    Boolean(fieldErrors.email),
                    "px-3.5 py-2.5"
                  )}
                />
                <FieldError message={fieldErrors.email} />
              </div>

              <div>
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    clearFieldError("password");
                  }}
                  placeholder="Enter your password"
                  className={fieldInputClass(
                    Boolean(fieldErrors.password),
                    "px-3.5 py-2.5"
                  )}
                />
                <FieldError message={fieldErrors.password} />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {loading ? "Signing in..." : "Sign in"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRegister} noValidate className="space-y-3.5">
              <div>
                <label
                  htmlFor="reg-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Full name
                </label>
                <input
                  id="reg-name"
                  type="text"
                  value={fullName}
                  onChange={(e) => {
                    setFullName(e.target.value);
                    clearFieldError("fullName");
                  }}
                  placeholder="e.g. Sara Ahmed"
                  className={fieldInputClass(
                    Boolean(fieldErrors.fullName),
                    "px-3.5 py-2"
                  )}
                />
                <FieldError message={fieldErrors.fullName} />
              </div>

              <div>
                <label
                  htmlFor="reg-email"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Email address
                </label>
                <input
                  id="reg-email"
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    clearFieldError("email");
                  }}
                  placeholder="you@example.com"
                  className={fieldInputClass(
                    Boolean(fieldErrors.email),
                    "px-3.5 py-2"
                  )}
                />
                <FieldError message={fieldErrors.email} />
              </div>

              <div>
                <label
                  htmlFor="reg-password"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Password (10+ characters)
                </label>
                <input
                  id="reg-password"
                  type="password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    clearFieldError("password");
                  }}
                  placeholder="Choose a strong password"
                  className={fieldInputClass(
                    Boolean(fieldErrors.password),
                    "px-3.5 py-2"
                  )}
                />
                <FieldError message={fieldErrors.password} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="reg-cnic"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    CNIC / National ID
                  </label>
                  <input
                    id="reg-cnic"
                    type="text"
                    value={cnic}
                    onChange={(e) => {
                      setCnic(e.target.value);
                      clearFieldError("cnic");
                    }}
                    placeholder="35202-1234567-1"
                    className={fieldInputClass(
                      Boolean(fieldErrors.cnic),
                      "px-3 py-2"
                    )}
                  />
                  <FieldError message={fieldErrors.cnic} />
                </div>
                <div>
                  <label
                    htmlFor="reg-income"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Monthly income (PKR)
                  </label>
                  <input
                    id="reg-income"
                    type="number"
                    value={monthlyIncome}
                    onChange={(e) => {
                      setMonthlyIncome(e.target.value);
                      clearFieldError("monthlyIncome");
                    }}
                    placeholder="75000"
                    className={fieldInputClass(
                      Boolean(fieldErrors.monthlyIncome),
                      "px-3 py-2"
                    )}
                  />
                  <FieldError message={fieldErrors.monthlyIncome} />
                </div>
              </div>

              <div>
                <label
                  htmlFor="reg-bank"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Bank account / IBAN
                </label>
                <input
                  id="reg-bank"
                  type="text"
                  value={bankAccount}
                  onChange={(e) => {
                    setBankAccount(e.target.value);
                    clearFieldError("bankAccount");
                  }}
                  placeholder="PK36SCBL0000001123456702"
                  className={fieldInputClass(
                    Boolean(fieldErrors.bankAccount),
                    "px-3.5 py-2"
                  )}
                />
                <FieldError message={fieldErrors.bankAccount} />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {loading ? "Creating account..." : "Create customer account"}
              </button>
            </form>
          )}
        </div>

        <p className="mt-5 flex items-center justify-center gap-1.5 text-xs text-slate-400">
          <Lock className="h-3.5 w-3.5" />
          <span>Protected by Argon2id, AES-256-GCM &amp; signed sessions</span>
        </p>
      </div>
    </div>
  );
}
