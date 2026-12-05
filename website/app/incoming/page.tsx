"use client";

import { useState } from "react";
import { AppShell, Card, ErrorNote, btnGhost, btnPrimary, td, th } from "@/components/AppShell";
import { StatusBadge, UrgencyBadge } from "@/components/StatusBadge";
import { api } from "@/lib/api";
import { fmtTime, usePoll } from "@/lib/usePoll";
import type { TargetStatus } from "@/lib/types";

const TABS: { label: string; status?: TargetStatus }[] = [
  { label: "Open" },
  { label: "Accepted by us", status: "ACCEPTED" },
  { label: "Rejected", status: "REJECTED" },
  { label: "Closed", status: "CLOSED" },
];

export default function IncomingPage() {
  const [tab, setTab] = useState(0);
  return (
    <AppShell title="Incoming requests">
      <div className="mb-4 flex gap-2">
        {TABS.map((t, i) => (
          <button key={t.label} onClick={() => setTab(i)} className={i === tab ? btnPrimary : btnGhost}>{t.label}</button>
        ))}
      </div>
      {/* key: remount per tab so polling uses that tab's filter */}
      <IncomingTable key={tab} status={TABS[tab].status} />
    </AppShell>
  );
}

function IncomingTable({ status }: { status?: TargetStatus }) {
  const list = usePoll(() => api.incoming(status));
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function act(id: number, kind: "accept" | "reject") {
    setBusyId(id);
    setError(null);
    setMessage(null);
    try {
      if (kind === "accept") {
        const r = await api.accept(id);
        setMessage(`Accepted request #${id}. Remaining stock: ${r.remaining_inventory}.`);
      } else {
        await api.reject(id);
        setMessage(`Declined request #${id}.`);
      }
    } catch (e) {
      setError((e as Error).message); // e.g. 409 "Request already accepted"
    } finally {
      setBusyId(null);
      list.reload();
    }
  }

  const rows = list.data ?? [];
  return (
    <Card>
      <ErrorNote message={error ?? list.error} />
      {message && <p className="mb-3 text-sm text-[var(--status-good)]">✓ {message}</p>}
      <table className="w-full">
        <thead>
          <tr><th className={th}>Urgency</th><th className={th}>From</th><th className={th}>Item</th><th className={th}>Requested</th><th className={th}>You have</th><th className={th}>Needed by</th><th className={th}>Notes</th><th className={th}>Status</th><th className={th}></th></tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const short = r.my_available_quantity < r.quantity;
            return (
              <tr key={r.request_id} className={r.urgency === "SOS" && r.target_status === "PENDING" ? "bg-[var(--status-critical)]/5" : ""}>
                <td className={td}><UrgencyBadge urgency={r.urgency} /></td>
                <td className={td}>
                  <div className="font-medium">{r.requesting_hospital.name}</div>
                  <div className="text-xs text-[var(--text-muted)]">{r.distance_km} km away</div>
                </td>
                <td className={td}>{r.item.name}</td>
                <td className={td}>{r.quantity} {r.item.unit}</td>
                <td className={`${td} ${short ? "text-[var(--status-critical)]" : ""}`}>{r.my_available_quantity}</td>
                <td className={td}>{fmtTime(r.needed_by)}</td>
                <td className={`${td} max-w-48 text-[var(--text-secondary)]`}>{r.notes ?? "—"}</td>
                <td className={td}><StatusBadge status={r.target_status} /></td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  {r.target_status === "PENDING" && (
                    <span className="space-x-2">
                      <button className={btnPrimary} disabled={busyId === r.request_id || short} title={short ? "Not enough stock" : ""} onClick={() => act(r.request_id, "accept")}>Accept</button>
                      <button className={btnGhost} disabled={busyId === r.request_id} onClick={() => act(r.request_id, "reject")}>Reject</button>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
          {list.data && rows.length === 0 && <tr><td className={td} colSpan={9}><span className="text-[var(--text-muted)]">Nothing here.</span></td></tr>}
        </tbody>
      </table>
    </Card>
  );
}
