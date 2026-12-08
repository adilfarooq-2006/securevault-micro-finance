"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, RefreshCw, Unlock } from "lucide-react";
import { StatusBadge } from "@/components/StatusBadge";

interface HealthData {
  status: string;
  database: { connected: boolean; engine: string; latencyMs: number };
  uptimeSeconds: number;
  activeSessions: number;
  lockedAccounts: number;
  totalUsers: number;
  crypto: { aesKeyVersion: string; ed25519Fingerprint: string };
}

interface SecurityEvent {
  id: string;
  actorRole: string;
  actorEmail: string | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata: Record<string, unknown>;
  timestamp: string;
}

interface ManagedUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  mfaEnabled: boolean;
  mfaConfigured: boolean;
  failedLoginCount: number;
  lockedUntil: string | null;
  isLocked: boolean;
}

type Tab = "users" | "events";

export function AdminPortal() {
  const [tab, setTab] = useState<Tab>("users");
  const [health, setHealth] = useState<HealthData | null>(null);
  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [unlockingId, setUnlockingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [healthRes, eventsRes] = await Promise.all([
        fetch("/api/admin/health"),
        fetch("/api/admin/security-events"),
      ]);
      if (!healthRes.ok || !eventsRes.ok) {
        setError("Unable to load IT Operations metrics.");
        return;
      }
      const [healthJson, eventsJson] = await Promise.all([
        healthRes.json(),
        eventsRes.json(),
      ]);
      setError(null);
      setHealth(healthJson);
      setEvents(eventsJson.events ?? []);
      setUsers(eventsJson.users ?? []);
    } catch {
      setError("Network error while loading system status.");
    } finally {
      setLoading(false);
    }
  }, []);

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

  async function handleUnlock(userId: string) {
    setUnlockingId(userId);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/admin/users/${userId}/unlock`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.message ?? "Unable to unlock account.");
        return;
      }
      setToast(data.message ?? "Account unlocked.");
      await loadData();
    } catch {
      setError("Network error while unlocking account.");
    } finally {
      setUnlockingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            IT Operations
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            System health, account lockouts, and security alerts (zero customer
            PII).
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-200/70 p-1 text-sm">
            <button
              type="button"
              onClick={() => setTab("users")}
              className={`rounded-md px-3.5 py-1.5 font-medium transition cursor-pointer ${
                tab === "users"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Accounts
            </button>
            <button
              type="button"
              onClick={() => setTab("events")}
              className={`rounded-md px-3.5 py-1.5 font-medium transition cursor-pointer ${
                tab === "events"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              Security Events
            </button>
          </div>
          <button
            type="button"
            onClick={loadData}
            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-100 cursor-pointer"
            title="Refresh"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>

      {health && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Database</p>
            <p className="mt-1 text-sm font-semibold text-emerald-700">
              {health.database.engine}
            </p>
            <p className="text-xs text-slate-400 mt-0.5">
              {health.database.latencyMs} ms ping
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Active sessions</p>
            <p className="mt-1 text-2xl font-semibold text-slate-900">
              {health.activeSessions}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Locked accounts</p>
            <p
              className={`mt-1 text-2xl font-semibold ${
                health.lockedAccounts > 0 ? "text-rose-600" : "text-slate-900"
              }`}
            >
              {health.lockedAccounts}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Key status</p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              AES {health.crypto.aesKeyVersion}
            </p>
            <p className="text-xs font-mono text-slate-400 mt-0.5 truncate">
              Ed25519 {health.crypto.ed25519Fingerprint.slice(0, 10)}
            </p>
          </div>
        </div>
      )}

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

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400">
          Loading IT Operations console...
        </div>
      ) : tab === "users" ? (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-5 py-3">Account</th>
                <th className="px-5 py-3">Role</th>
                <th className="px-5 py-3">MFA</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="px-5 py-3.5">
                    <p className="font-medium text-slate-900">{u.fullName}</p>
                    <p className="text-xs text-slate-400">{u.email}</p>
                  </td>
                  <td className="px-5 py-3.5 text-xs text-slate-600">
                    {u.role}
                  </td>
                  <td className="px-5 py-3.5">
                    {u.mfaConfigured ? (
                      <StatusBadge variant="success">Enrolled</StatusBadge>
                    ) : u.mfaEnabled ? (
                      <StatusBadge variant="warning">Pending setup</StatusBadge>
                    ) : (
                      <StatusBadge variant="neutral">Optional</StatusBadge>
                    )}
                  </td>
                  <td className="px-5 py-3.5">
                    {u.isLocked ? (
                      <StatusBadge variant="danger">
                        Locked ({u.failedLoginCount} failed)
                      </StatusBadge>
                    ) : (
                      <StatusBadge variant="success">Active</StatusBadge>
                    )}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    {u.isLocked || u.failedLoginCount > 0 ? (
                      <button
                        type="button"
                        disabled={unlockingId === u.id}
                        onClick={() => handleUnlock(u.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                      >
                        <Unlock className="h-3.5 w-3.5" />
                        <span>
                          {unlockingId === u.id ? "Unlocking..." : "Unlock"}
                        </span>
                      </button>
                    ) : (
                      <span className="text-xs text-slate-300">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-x-auto">
          {events.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-400">
              No security incidents recorded yet.
            </div>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Time</th>
                  <th className="px-5 py-3">Event</th>
                  <th className="px-5 py-3">Actor</th>
                  <th className="px-5 py-3">Target</th>
                  <th className="px-5 py-3">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-5 py-3 whitespace-nowrap text-slate-500">
                      {new Date(ev.timestamp).toLocaleString("en-GB", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-5 py-3">
                      <StatusBadge
                        variant={
                          ev.action === "USER_UNLOCKED" ? "info" : "danger"
                        }
                      >
                        {ev.action}
                      </StatusBadge>
                    </td>
                    <td className="px-5 py-3 text-slate-700">
                      {ev.actorEmail ?? ev.actorRole}
                    </td>
                    <td className="px-5 py-3 text-slate-600">
                      {ev.targetType}
                    </td>
                    <td className="px-5 py-3 font-mono text-slate-500 max-w-xs truncate">
                      {String(
                        ev.metadata.reason ??
                          ev.metadata.ipAddress ??
                          JSON.stringify(ev.metadata)
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
