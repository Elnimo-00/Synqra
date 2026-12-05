"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AppShell, Card, ErrorNote, btnGhost, btnPrimary, input, td, th } from "@/components/AppShell";
import { StatusBadge, UrgencyBadge } from "@/components/StatusBadge";
import { api } from "@/lib/api";
import { fmtTime, usePoll } from "@/lib/usePoll";
import type { Item, Urgency } from "@/lib/types";

export default function RequestsPage() {
  return (
    <AppShell title="Request supplies">
      <RequestsBody />
    </AppShell>
  );
}

function RequestsBody() {
  const mine = usePoll(api.myRequests);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function cancel(id: number) {
    setBusyId(id);
    try {
      await api.cancelRequest(id);
      mine.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <NewRequestForm onCreated={mine.reload} />
      <Card title="Our requests">
        <ErrorNote message={error ?? mine.error} />
        <table className="w-full">
          <thead>
            <tr><th className={th}>#</th><th className={th}>Item</th><th className={th}>Qty</th><th className={th}>Urgency</th><th className={th}>Needed by</th><th className={th}>Matched</th><th className={th}>Status</th><th className={th}></th></tr>
          </thead>
          <tbody>
            {(mine.data ?? []).map((r) => (
              <tr key={r.id}>
                <td className={td}>{r.id}</td>
                <td className={`${td} font-medium`}>{r.item_name}</td>
                <td className={td}>{r.quantity} {r.unit}</td>
                <td className={td}><UrgencyBadge urgency={r.urgency} /></td>
                <td className={td}>{fmtTime(r.needed_by)}</td>
                <td className={td}>{r.matched_hospitals} hospital{r.matched_hospitals === 1 ? "" : "s"}</td>
                <td className={td}>
                  <StatusBadge status={r.status} />
                  {r.accepted_by && <div className="text-xs text-[var(--text-secondary)]">by {r.accepted_by.name}</div>}
                </td>
                <td className={`${td} text-right`}>
                  {r.status === "OPEN" && (
                    <button className={btnGhost} disabled={busyId === r.id} onClick={() => cancel(r.id)}>Cancel</button>
                  )}
                </td>
              </tr>
            ))}
            {mine.data?.length === 0 && <tr><td className={td} colSpan={8}><span className="text-[var(--text-muted)]">No requests yet.</span></td></tr>}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function NewRequestForm({ onCreated }: { onCreated: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [itemId, setItemId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [urgency, setUrgency] = useState<Urgency>("NORMAL");
  const [neededBy, setNeededBy] = useState("");
  const [text, setText] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    api.items().then(setItems, (e: Error) => setError(e.message));
  }, []);

  const unit = items.find((i) => String(i.id) === itemId)?.unit;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const r = await api.createRequest({
        item_id: Number(itemId),
        quantity: Number(quantity),
        urgency,
        original_request_text: text || undefined,
        notes: notes || undefined,
        needed_by: neededBy ? new Date(neededBy).toISOString() : undefined,
      });
      setMessage(
        r.matched_hospitals > 0
          ? `Request #${r.id} sent to ${r.matched_hospitals} nearby hospital${r.matched_hospitals === 1 ? "" : "s"} with enough stock.`
          : `Request #${r.id} created, but no nearby hospital has ${r.quantity} ${r.item.unit} right now.`,
      );
      setQuantity("");
      setText("");
      setNotes("");
      setNeededBy("");
      setUrgency("NORMAL");
      onCreated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="New request">
      <form onSubmit={submit} className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <label className="text-sm md:col-span-2">
          <span className="mb-1 block font-medium">Item</span>
          <select className={input} value={itemId} onChange={(e) => setItemId(e.target.value)} required>
            <option value="">Select an item…</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.category})</option>)}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">Quantity{unit ? ` (${unit})` : ""}</span>
          <input className={input} type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
        </label>
        <label className="text-sm">
          <span className="mb-1 block font-medium">Needed by</span>
          <input className={input} type="datetime-local" value={neededBy} onChange={(e) => setNeededBy(e.target.value)} />
        </label>
        <label className="text-sm md:col-span-2">
          <span className="mb-1 block font-medium">Describe the need</span>
          <input className={input} placeholder="e.g. O-negative blood for emergency surgery" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <label className="text-sm md:col-span-2">
          <span className="mb-1 block font-medium">Notes</span>
          <input className={input} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <div className="flex items-center gap-4 md:col-span-4">
          <label className="inline-flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={urgency === "SOS"} onChange={(e) => setUrgency(e.target.checked ? "SOS" : "NORMAL")} className="h-4 w-4 accent-[var(--status-critical)]" />
            <span className="text-[var(--status-critical)]">⚠ SOS — urgent</span>
          </label>
          <button className={`${btnPrimary} ml-auto`} disabled={busy}>{busy ? "Finding nearby hospitals…" : "Send request"}</button>
        </div>
      </form>
      <div className="mt-3">
        <ErrorNote message={error} />
        {message && <p className="text-sm text-[var(--status-good)]">✓ {message}</p>}
      </div>
    </Card>
  );
}
