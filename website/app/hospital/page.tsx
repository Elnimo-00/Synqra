"use client";

import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { StatusBadge } from "@/components/StatusBadge";
import { useAuth } from "@/lib/auth";
import { api, ApiError } from "@/lib/api";
import type { AssetStatus, Transaction } from "@/lib/types";

function HospitalDashboard() {
  const { auth, logout } = useAuth();
  const token = auth!.token;
  const hospitalId = auth!.hospitalId!;

  const [status, setStatus] = useState<AssetStatus[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // quiet = background poll: don't flash the "refreshing…" label every few seconds.
  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    setError(null);
    try {
      const [statusRes, txRes] = await Promise.all([api.myStatus(token), api.myTransactions(token)]);
      setStatus(statusRes);
      setTransactions(txRes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load data");
    } finally {
      setRefreshing(false);
    }
  }, [token]);

  useEffect(() => {
    // One-time load on mount (refresh is also called explicitly after every mutation
    // below) -- not the repeated-setState-causes-cascading-renders case this rule guards.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh();
    // The agents act asynchronously on their own poll cycles, so re-fetch periodically --
    // otherwise a new match/status flip only appears after a manual reload.
    const id = setInterval(() => refresh(true), 5000);
    return () => clearInterval(id);
  }, [refresh]);

  async function handleUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadMessage(null);
    setError(null);
    try {
      const res = await api.uploadAsset(token, file);
      setUploadMessage(`Stored ${res.chunks_stored} item(s) from ${res.filename}`);
      refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Upload failed");
    } finally {
      e.target.value = "";
    }
  }

  async function handleApprove(id: number) {
    setError(null);
    try {
      await api.approveTransaction(token, id);
      refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Approve failed");
    }
  }

  async function handleReject(id: number) {
    setError(null);
    try {
      await api.rejectTransaction(token, id);
      refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Reject failed");
    }
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold" style={{ color: "var(--text-primary)" }}>
          {hospitalId}
        </h1>
        <button onClick={logout} className="text-sm" style={{ color: "var(--text-secondary)" }}>
          Log out
        </button>
      </div>

      {error && (
        <p className="mt-4 text-sm" style={{ color: "var(--status-critical)" }}>
          {error}
        </p>
      )}

      <section className="mt-6">
        <h2 className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>
          Upload inventory
        </h2>
        <input type="file" accept=".csv,.pdf,.txt" onChange={handleUpload} className="mt-2 text-sm" />
        {uploadMessage && (
          <p className="mt-2 text-sm" style={{ color: "var(--status-good)" }}>
            {uploadMessage}
          </p>
        )}
      </section>

      <section className="mt-8">
        <h2 className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>
          Inventory status {refreshing && "· refreshing…"}
        </h2>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr style={{ color: "var(--text-muted)" }} className="text-left">
                <th className="py-1 pr-4">Item</th>
                <th className="py-1 pr-4">Category</th>
                <th className="py-1 pr-4">Qty</th>
                <th className="py-1">Status</th>
              </tr>
            </thead>
            <tbody>
              {status.map((s) => (
                <tr key={s.item_description} style={{ borderTop: "1px solid var(--gridline)" }}>
                  <td className="py-1.5 pr-4">{s.item_description}</td>
                  <td className="py-1.5 pr-4">{s.category}</td>
                  <td className="py-1.5 pr-4">
                    {s.quantity} {s.unit}
                  </td>
                  <td className="py-1.5">
                    <StatusBadge status={s.status} />
                  </td>
                </tr>
              ))}
              {status.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-4 text-center" style={{ color: "var(--text-muted)" }}>
                    No analyzed inventory yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-8">
        <h2 className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>
          Transactions
        </h2>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr style={{ color: "var(--text-muted)" }} className="text-left">
                <th className="py-1 pr-4">Item</th>
                <th className="py-1 pr-4">From</th>
                <th className="py-1 pr-4">To</th>
                <th className="py-1 pr-4">Status</th>
                <th className="py-1"></th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((t) => {
                const isParty =
                  t.status === "pending_approval" &&
                  (t.from_hospital === hospitalId || t.to_hospital === hospitalId);
                const alreadyApproved =
                  (t.from_hospital === hospitalId && t.approved_by_from) ||
                  (t.to_hospital === hospitalId && t.approved_by_to);
                return (
                  <tr key={t.id} style={{ borderTop: "1px solid var(--gridline)" }}>
                    <td className="py-1.5 pr-4">{t.item_description}</td>
                    <td className="py-1.5 pr-4">{t.from_hospital ?? "—"}</td>
                    <td className="py-1.5 pr-4">{t.to_hospital ?? "donation"}</td>
                    <td className="py-1.5 pr-4">
                      <StatusBadge status={t.status} />
                    </td>
                    <td className="py-1.5">
                      {isParty && !alreadyApproved && (
                        <div className="flex gap-2">
                          <button
                            onClick={() => handleApprove(t.id)}
                            className="rounded px-2 py-1 text-xs font-medium text-white"
                            style={{ background: "var(--status-good)" }}
                          >
                            Approve
                          </button>
                          <button
                            onClick={() => handleReject(t.id)}
                            className="rounded px-2 py-1 text-xs font-medium text-white"
                            style={{ background: "var(--status-critical)" }}
                          >
                            Reject
                          </button>
                        </div>
                      )}
                      {isParty && alreadyApproved && (
                        <span className="text-xs" style={{ color: "var(--text-muted)" }}>
                          Waiting on other side
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {transactions.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-4 text-center" style={{ color: "var(--text-muted)" }}>
                    No transactions yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

export default function Page() {
  return (
    <ProtectedRoute role="hospital">
      <HospitalDashboard />
    </ProtectedRoute>
  );
}
