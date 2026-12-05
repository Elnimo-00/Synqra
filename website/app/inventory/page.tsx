"use client";

import { useRef, useState } from "react";
import { AppShell, Card, ErrorNote, btnGhost, btnPrimary, input, td, th } from "@/components/AppShell";
import { api } from "@/lib/api";
import { fmtTime, usePoll } from "@/lib/usePoll";
import type { InventoryRow, UploadResult } from "@/lib/types";

export default function InventoryPage() {
  return (
    <AppShell title="Inventory">
      <InventoryBody />
    </AppShell>
  );
}

function InventoryBody() {
  const inv = usePoll(api.inventory, 10000);
  const [filter, setFilter] = useState("");
  const rows = (inv.data ?? []).filter((r) =>
    `${r.item.name} ${r.item.category}`.toLowerCase().includes(filter.toLowerCase()),
  );

  return (
    <>
      <UploadCard onDone={inv.reload} />
      <Card
        title={`Stock (${inv.data?.length ?? 0} items)`}
        action={<input className={`${input} w-56`} placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      >
        <ErrorNote message={inv.error} />
        <table className="w-full">
          <thead>
            <tr><th className={th}>Item</th><th className={th}>Category</th><th className={th}>Available</th><th className={th}>Unit</th><th className={th}>Updated</th><th className={th}></th></tr>
          </thead>
          <tbody>
            {rows.map((r) => <InventoryLine key={r.id} row={r} onSaved={inv.reload} />)}
            {rows.length === 0 && (
              <tr><td className={td} colSpan={6}><span className="text-[var(--text-muted)]">{inv.data ? "No items." : "Loading…"}</span></td></tr>
            )}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function InventoryLine({ row, onSaved }: { row: InventoryRow; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(row.quantity_available));
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const q = Number(value);
    if (!Number.isInteger(q) || q < 0) return setError("Whole number ≥ 0");
    try {
      await api.setInventory(row.item.id, q);
      setEditing(false);
      setError(null);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <tr>
      <td className={`${td} font-medium`}>{row.item.name}</td>
      <td className={td}>{row.item.category}</td>
      <td className={td}>
        {editing ? (
          <input className={`${input} w-24 py-1`} value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} autoFocus />
        ) : (
          <span className={row.quantity_available === 0 ? "text-[var(--status-critical)]" : ""}>{row.quantity_available}</span>
        )}
        {error && <div className="text-xs text-[var(--status-critical)]">{error}</div>}
      </td>
      <td className={td}>{row.item.unit}</td>
      <td className={td}>{fmtTime(row.updated_at)}</td>
      <td className={`${td} text-right`}>
        {editing ? (
          <span className="space-x-2">
            <button className={btnPrimary} onClick={save}>Save</button>
            <button className={btnGhost} onClick={() => { setEditing(false); setValue(String(row.quantity_available)); setError(null); }}>Cancel</button>
          </span>
        ) : (
          <button className={btnGhost} onClick={() => { setValue(String(row.quantity_available)); setEditing(true); }}>Edit</button>
        )}
      </td>
    </tr>
  );
}

const TEMPLATE = "item,quantity\nO negative blood,20\nN95 respirators,1500\n";

function UploadCard({ onDone }: { onDone: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function upload() {
    const file = fileRef.current?.files?.[0];
    if (!file) return setError("Choose a CSV file first.");
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.uploadInventory(file));
      if (fileRef.current) fileRef.current.value = "";
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Upload inventory CSV"
      action={
        <a className="text-sm text-[var(--accent)]" href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE)}`} download="inventory-template.csv">
          Download template
        </a>
      }
    >
      <p className="mb-3 text-sm text-[var(--text-secondary)]">
        Columns: <code>item</code> (catalog name) or <code>item_id</code>, and <code>quantity</code>. Listed items are set to the given quantity; others are left unchanged.
      </p>
      <div className="flex items-center gap-3">
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="text-sm file:mr-3 file:rounded-md file:border file:border-[var(--border)] file:bg-transparent file:px-3 file:py-1.5 file:text-sm" />
        <button className={btnPrimary} onClick={upload} disabled={busy}>{busy ? "Uploading…" : "Upload"}</button>
      </div>
      <ErrorNote message={error} />
      {result && (
        <div className="mt-3 text-sm">
          <span className="text-[var(--status-good)]">✓ Updated {result.updated} item{result.updated === 1 ? "" : "s"}.</span>
          {result.skipped.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-[var(--status-serious)]">
              {result.skipped.map((s) => <li key={s.line}>Line {s.line}: {s.reason}</li>)}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
