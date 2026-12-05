"use client";

import Link from "next/link";
import { AppShell, Card, td, th } from "@/components/AppShell";
import { StatTile } from "@/components/StatTile";
import { StatusBadge, UrgencyBadge } from "@/components/StatusBadge";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { fmtTime, usePoll } from "@/lib/usePoll";
import type { IncomingRequest, InventoryRow } from "@/lib/types";

const none = () => Promise.resolve([] as never[]);

export default function Dashboard() {
  const { auth } = useAuth();
  const isManager = auth?.user.role === "inventory_manager";
  return <AppShell title="Dashboard">{auth && <DashboardBody isManager={isManager} />}</AppShell>;
}

function DashboardBody({ isManager }: { isManager: boolean }) {
  const mine = usePoll(api.myRequests);
  const incoming = usePoll<IncomingRequest[]>(isManager ? () => api.incoming() : none);
  const inventory = usePoll<InventoryRow[]>(isManager ? api.inventory : none, 15000);

  const pending = (incoming.data ?? []).filter((r) => r.target_status === "PENDING");
  const sos = pending.filter((r) => r.urgency === "SOS");
  const open = (mine.data ?? []).filter((r) => r.status === "OPEN");
  const accepted = (mine.data ?? []).filter((r) => r.status === "ACCEPTED");

  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {isManager && <StatTile label="Incoming pending" value={pending.length} tone={pending.length ? "warning" : undefined} />}
        {isManager && <StatTile label="SOS waiting on us" value={sos.length} tone={sos.length ? "critical" : "good"} />}
        <StatTile label="Our open requests" value={open.length} />
        <StatTile label="Our requests accepted" value={accepted.length} tone={accepted.length ? "good" : undefined} />
        {isManager && !!inventory.data && <StatTile label="Items in stock" value={inventory.data.filter((r) => r.quantity_available > 0).length} />}
      </div>

      {isManager && (
        <Card title="Needs a response" action={<Link href="/incoming" className="text-sm text-[var(--accent)]">All incoming →</Link>}>
          {pending.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)]">Nothing waiting on your hospital.</p>
          ) : (
            <table className="w-full">
              <thead><tr><th className={th}>Urgency</th><th className={th}>From</th><th className={th}>Item</th><th className={th}>Qty</th><th className={th}>You have</th><th className={th}>Needed by</th></tr></thead>
              <tbody>
                {pending.slice(0, 5).map((r) => (
                  <tr key={r.request_id}>
                    <td className={td}><UrgencyBadge urgency={r.urgency} /></td>
                    <td className={td}>{r.requesting_hospital.name}<span className="text-[var(--text-muted)]"> · {r.distance_km} km</span></td>
                    <td className={td}>{r.item.name}</td>
                    <td className={td}>{r.quantity} {r.item.unit}</td>
                    <td className={td}>{r.my_available_quantity}</td>
                    <td className={td}>{fmtTime(r.needed_by)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      <Card title="Our recent requests" action={<Link href="/requests" className="text-sm text-[var(--accent)]">New request →</Link>}>
        {(mine.data ?? []).length === 0 ? (
          <p className="text-sm text-[var(--text-muted)]">No requests yet.</p>
        ) : (
          <table className="w-full">
            <thead><tr><th className={th}>Item</th><th className={th}>Qty</th><th className={th}>Urgency</th><th className={th}>Status</th><th className={th}>Created</th></tr></thead>
            <tbody>
              {(mine.data ?? []).slice(0, 5).map((r) => (
                <tr key={r.id}>
                  <td className={td}>{r.item_name}</td>
                  <td className={td}>{r.quantity} {r.unit}</td>
                  <td className={td}><UrgencyBadge urgency={r.urgency} /></td>
                  <td className={td}><StatusBadge status={r.status} />{r.accepted_by && <span className="text-sm text-[var(--text-secondary)]"> by {r.accepted_by.name}</span>}</td>
                  <td className={td}>{fmtTime(r.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}
