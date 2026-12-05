"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { StatusBadge } from "@/components/StatusBadge";
import { StatTile } from "@/components/StatTile";
import { useAuth } from "@/lib/auth";
import { api, ApiError } from "@/lib/api";
import type { AdminOverview, DemandSignal } from "@/lib/types";

const CATEGORY_OPTIONS = [
  "iv_catheter",
  "pediatric_antiviral",
  "flu_vaccine",
  "chickenpox_treatment",
  "antimalarial",
  "ground_beef",
  "canned_vegetables",
];

function AdminDashboard() {
  const { auth, logout } = useAuth();
  const token = auth!.token;

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [signals, setSignals] = useState<DemandSignal[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [category, setCategory] = useState(CATEGORY_OPTIONS[0]);
  const [region, setRegion] = useState("national");
  const [multiplier, setMultiplier] = useState("2.0");
  const [simMessage, setSimMessage] = useState<string | null>(null);

  // quiet = background poll: don't flash the "refreshing…" label every few seconds.
  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    setError(null);
    try {
      const [ov, sig] = await Promise.all([api.adminOverview(token), api.activeSignals(token)]);
      setOverview(ov);
      setSignals(sig);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load overview");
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

  async function handleSimulate(e: FormEvent) {
    e.preventDefault();
    setSimMessage(null);
    setError(null);
    try {
      await api.simulateOutbreak(token, {
        category,
        region,
        demand_multiplier: parseFloat(multiplier),
        source: "manual override (admin dashboard)",
      });
      setSimMessage(`Injected demand signal: ${category} × ${multiplier} (${region})`);
      refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Simulation failed");
    }
  }

  async function handleEnd(cat?: string) {
    setSimMessage(null);
    setError(null);
    try {
      const { deactivated } = await api.endOutbreak(token, cat);
      setSimMessage(
        `Ended ${deactivated} signal(s)${cat ? ` for ${cat}` : ""} — statuses return to baseline on the next analysis cycle`,
      );
      refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Ending outbreak failed");
    }
  }

  const health = overview?.pipeline_health?.snapshot;
  const txByStatus = health?.transactions_by_status ?? {};

  return (
    <main className="mx-auto max-w-5xl px-4 py-8">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold" style={{ color: "var(--text-primary)" }}>
          Admin overview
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

      <section className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Open deficits" value={health?.open_deficits ?? "—"} tone="critical" />
        <StatTile label="Open surplus" value={health?.open_surplus ?? "—"} tone="warning" />
        <StatTile label="Pending approval" value={txByStatus["pending_approval"] ?? 0} tone="warning" />
        <StatTile label="Settled" value={txByStatus["settled"] ?? 0} tone="good" />
      </section>
      {overview?.pipeline_health && (
        <p className="mt-2 text-xs" style={{ color: "var(--text-muted)" }}>
          Last watchdog cycle: {new Date(overview.pipeline_health.recorded_at).toLocaleString()}
        </p>
      )}

      <section
        className="mt-10 rounded-lg border p-4"
        style={{ borderColor: "var(--border)", background: "var(--surface-1)" }}
      >
        <h2 className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>
          Simulate an outbreak / seasonal surge
        </h2>
        <form onSubmit={handleSimulate} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="flex flex-col text-xs" style={{ color: "var(--text-muted)" }}>
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 rounded border px-2 py-1 text-sm"
              style={{
                borderColor: "var(--border)",
                color: "var(--text-primary)",
                background: "var(--surface-1)",
              }}
            >
              {CATEGORY_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-xs" style={{ color: "var(--text-muted)" }}>
            Region
            <input
              value={region}
              onChange={(e) => setRegion(e.target.value)}
              className="mt-1 rounded border px-2 py-1 text-sm"
              style={{
                borderColor: "var(--border)",
                color: "var(--text-primary)",
                background: "var(--surface-1)",
              }}
            />
          </label>
          <label className="flex flex-col text-xs" style={{ color: "var(--text-muted)" }}>
            Demand multiplier
            <input
              value={multiplier}
              onChange={(e) => setMultiplier(e.target.value)}
              type="number"
              step="0.1"
              min="1"
              className="mt-1 w-24 rounded border px-2 py-1 text-sm"
              style={{
                borderColor: "var(--border)",
                color: "var(--text-primary)",
                background: "var(--surface-1)",
              }}
            />
          </label>
          <button
            type="submit"
            className="rounded-md px-3 py-2 text-sm font-medium text-white"
            style={{ background: "var(--status-serious)" }}
          >
            Trigger
          </button>
        </form>
        {simMessage && (
          <p className="mt-2 text-sm" style={{ color: "var(--status-good)" }}>
            {simMessage}
          </p>
        )}

        <div className="mt-5 flex items-center justify-between">
          <h3 className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
            Active outbreak signals
          </h3>
          {signals.length > 0 && (
            <button
              onClick={() => handleEnd()}
              className="rounded-md border px-2 py-1 text-xs"
              style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}
            >
              End all
            </button>
          )}
        </div>
        <ul className="mt-2 text-sm">
          {signals.map((sig) => (
            <li
              key={sig.id}
              className="flex items-center justify-between gap-3 py-1.5"
              style={{ borderTop: "1px solid var(--gridline)" }}
            >
              <span style={{ color: "var(--text-primary)" }}>
                <strong>{sig.category}</strong> × {Number(sig.demand_multiplier).toFixed(2)} ({sig.region})
                {sig.source && (
                  <span className="ml-2 text-xs" style={{ color: "var(--text-muted)" }}>
                    {sig.source}
                  </span>
                )}
              </span>
              <button
                onClick={() => handleEnd(sig.category)}
                className="shrink-0 rounded-md border px-2 py-1 text-xs"
                style={{ borderColor: "var(--border)", color: "var(--text-secondary)" }}
              >
                End
              </button>
            </li>
          ))}
          {signals.length === 0 && (
            <li className="py-1.5 text-xs" style={{ color: "var(--text-muted)" }}>
              None — all hospitals at baseline demand.
            </li>
          )}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>
          Asset status across hospitals {refreshing && "· refreshing…"}
        </h2>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr style={{ color: "var(--text-muted)" }} className="text-left">
                <th className="py-1 pr-4">Hospital</th>
                <th className="py-1 pr-4">Item</th>
                <th className="py-1 pr-4">Category</th>
                <th className="py-1 pr-4">Qty</th>
                <th className="py-1">Status</th>
              </tr>
            </thead>
            <tbody>
              {overview?.asset_status.map((s) => (
                <tr key={s.id} style={{ borderTop: "1px solid var(--gridline)" }}>
                  <td className="py-1.5 pr-4">{s.hospital_id}</td>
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
              {(!overview || overview.asset_status.length === 0) && (
                <tr>
                  <td colSpan={5} className="py-4 text-center" style={{ color: "var(--text-muted)" }}>
                    No analyzed inventory yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mt-10">
        <h2 className="text-sm font-medium" style={{ color: "var(--text-secondary)" }}>
          All transactions
        </h2>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr style={{ color: "var(--text-muted)" }} className="text-left">
                <th className="py-1 pr-4">Item</th>
                <th className="py-1 pr-4">From</th>
                <th className="py-1 pr-4">To</th>
                <th className="py-1 pr-4">Qty</th>
                <th className="py-1">Status</th>
              </tr>
            </thead>
            <tbody>
              {overview?.transactions.map((t) => (
                <tr key={t.id} style={{ borderTop: "1px solid var(--gridline)" }}>
                  <td className="py-1.5 pr-4">{t.item_description}</td>
                  <td className="py-1.5 pr-4">{t.from_hospital ?? "—"}</td>
                  <td className="py-1.5 pr-4">{t.to_hospital ?? "donation"}</td>
                  <td className="py-1.5 pr-4">{t.quantity ?? "—"}</td>
                  <td className="py-1.5">
                    <StatusBadge status={t.status} />
                  </td>
                </tr>
              ))}
              {(!overview || overview.transactions.length === 0) && (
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
    <ProtectedRoute role="admin">
      <AdminDashboard />
    </ProtectedRoute>
  );
}
