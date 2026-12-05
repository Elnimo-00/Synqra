import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, FileText, Package, Plus, Search, X } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { ApiError } from "../../api/client";
import { catalogApi } from "../../api/catalog.api";
import { inventoryApi } from "../../api/inventory.api";
import { useAuth } from "../../auth/AuthProvider";
import { InventoryUploadDialog } from "../../components/domain/InventoryUploadDialog";
import { PageHeader } from "../../components/layout/PageHeader";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { Skeleton } from "../../components/ui/Skeleton";
import { SplitButton } from "../../components/ui/SplitButton";
import type { InventoryRecord, InventoryUploadKind } from "../../types/inventory";

type Toast = { variant: "ok" | "warn" | "alert"; title: string; body: string };

const formatNumber = (value: number) => value.toLocaleString("en-US");
const formatUpdated = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const parseQuantity = (raw: string): { value?: number; error?: string } => {
  const trimmed = raw.trim();
  if (trimmed === "") return { error: "Enter a quantity. Use 0 if you have none to share." };
  if (!/^\d+$/.test(trimmed)) return { error: trimmed.startsWith("-") ? "Quantity can't be negative." : "Use whole numbers only." };
  return { value: Number(trimmed) };
};

export function InventoryPage() {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [upload, setUpload] = useState<InventoryUploadKind | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ itemId: number; draft: string } | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  const inventoryQuery = useQuery({ queryKey: ["inventory"], queryFn: () => inventoryApi.list(accessToken!), enabled: Boolean(accessToken) });
  const inventory = useMemo(() => inventoryQuery.data ?? [], [inventoryQuery.data]);

  useEffect(() => { if (!toast) return; const timeout = window.setTimeout(() => setToast(null), toast.variant === "ok" ? 5000 : 9000); return () => window.clearTimeout(timeout); }, [toast]);

  const updateMutation = useMutation({
    mutationFn: ({ itemId, quantity }: { itemId: number; quantity: number }) => inventoryApi.update(accessToken!, itemId, { quantity_available: quantity }),
    onSuccess: async (record) => {
      setEditing(null);
      setToast({ variant: "ok", title: "Inventory updated", body: `${record.item.name}: ${formatNumber(record.quantity_available)} ${record.item.unit} available to share.` });
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["inventory"] }), queryClient.invalidateQueries({ queryKey: ["incoming-requests"] })]);
    },
    onError: (error) => setToast({ variant: "alert", title: "Couldn't save", body: error instanceof ApiError ? error.detail : "Please try again." }),
  });

  const categories = useMemo(() => [...new Set(inventory.map((record) => record.item.category))].sort(), [inventory]);
  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return inventory
      .filter((record) => (!category || record.item.category === category) && (!query || record.item.name.toLowerCase().includes(query) || record.item.category.toLowerCase().includes(query)))
      .sort((a, b) => a.item.name.localeCompare(b.item.name));
  }, [inventory, search, category]);

  const draftCheck = editing ? parseQuantity(editing.draft) : null;
  const saveEdit = (record: InventoryRecord) => {
    if (!editing || draftCheck?.error || draftCheck?.value === undefined || draftCheck.value === record.quantity_available) return;
    updateMutation.mutate({ itemId: record.item.id, quantity: draftCheck.value });
  };

  return <>
    <PageHeader
      title="Inventory"
      subtitle="How much of each item you can share. Accepting a request deducts from it automatically."
      actions={<SplitButton
        icon={Plus}
        onClick={() => setAdding(true)}
        menuLabel="More ways to add items"
        items={[
          { key: "csv", label: "Upload CSV", description: "Bulk update from a spreadsheet", icon: FileSpreadsheet, onSelect: () => setUpload("csv") },
          { key: "pdf", label: "Upload PDF", description: "Import a stock report", icon: FileText, onSelect: () => setUpload("pdf") },
        ]}
      >Add item</SplitButton>}
    />

    <Card title="Your items" subtitle={inventoryQuery.isSuccess ? `${inventory.length} items · Other hospitals can request up to the quantity you set here.` : undefined} className="inventory-card-list">
      {inventoryQuery.isPending && <Skeleton className="inventory-skeleton" />}
      {inventoryQuery.isError && <EmptyState title="Couldn't load your inventory" description={inventoryQuery.error instanceof ApiError ? inventoryQuery.error.detail : "Check your connection and try again."} action={<Button variant="secondary" onClick={() => inventoryQuery.refetch()}>Try again</Button>} />}
      {inventoryQuery.isSuccess && inventory.length === 0 && <EmptyState title="You're not tracking any items yet" description="Add items one by one, or upload a CSV or PDF to add many at once." action={<Button onClick={() => setAdding(true)}><Plus aria-hidden="true" />Add item</Button>} />}
      {inventoryQuery.isSuccess && inventory.length > 0 && <>
        <div className="inventory-toolbar">
          <label className="inventory-search"><Search aria-hidden="true" /><span className="sr-only">Search inventory</span>
            <input type="search" placeholder="Search by item or category" value={search} onChange={(event) => setSearch(event.target.value)} />
            {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X aria-hidden="true" /></button>}
          </label>
          <div className="inventory-cats" role="group" aria-label="Filter by category">
            <button type="button" className={!category ? "is-on" : ""} aria-pressed={!category} onClick={() => setCategory(null)}>All <em>{inventory.length}</em></button>
            {categories.map((name) => <button type="button" key={name} className={category === name ? "is-on" : ""} aria-pressed={category === name} onClick={() => setCategory(name)}>{name} <em>{inventory.filter((record) => record.item.category === name).length}</em></button>)}
          </div>
        </div>
        {rows.length === 0
          ? <EmptyState title="No items match" description="Try another search or category." action={<Button variant="secondary" onClick={() => { setSearch(""); setCategory(null); }}>Clear filters</Button>} />
          : <div className="inventory-table-wrap"><table className="inventory-table">
            <thead><tr><th scope="col">Item</th><th scope="col">Available to share</th><th scope="col">Last updated</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{rows.map((record) => {
              const isEditing = editing?.itemId === record.item.id;
              const saving = isEditing && updateMutation.isPending;
              return <tr key={record.id} className={isEditing ? "is-editing" : ""}>
                <td><div className="inventory-item"><span className="inventory-item__thumb">{record.item.image_url ? <img src={record.item.image_url} alt="" /> : <Package aria-hidden="true" />}</span><div><strong>{record.item.name}</strong><small>{record.item.category} · counted in {record.item.unit}</small></div></div></td>
                <td>{isEditing
                  ? <div className="inventory-edit">
                    <span className={`inventory-edit__field ${draftCheck?.error ? "has-error" : ""}`}>
                      <input autoFocus inputMode="numeric" aria-label={`Quantity available for ${record.item.name}`} aria-invalid={Boolean(draftCheck?.error)} value={editing.draft} disabled={saving}
                        onChange={(event) => setEditing({ itemId: record.item.id, draft: event.target.value })}
                        onKeyDown={(event) => { if (event.key === "Enter") saveEdit(record); if (event.key === "Escape") setEditing(null); }} />
                      <span>{record.item.unit}</span>
                    </span>
                    {draftCheck?.error && <span className="field__error">{draftCheck.error}</span>}
                  </div>
                  : <span className={`inventory-qty ${record.quantity_available === 0 ? "is-zero" : ""}`}><strong>{formatNumber(record.quantity_available)}</strong> {record.item.unit}{record.quantity_available === 0 && <Chip variant="alert">Out of stock</Chip>}</span>}</td>
                <td className="inventory-muted">{formatUpdated(record.updated_at)}</td>
                <td className="inventory-actions">{isEditing
                  ? <><Button size="sm" variant="secondary" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button><Button size="sm" onClick={() => saveEdit(record)} loading={saving} disabled={Boolean(draftCheck?.error) || draftCheck?.value === record.quantity_available}>Save</Button></>
                  : <Button size="sm" variant="secondary" onClick={() => setEditing({ itemId: record.item.id, draft: String(record.quantity_available) })} disabled={updateMutation.isPending}>Update</Button>}</td>
              </tr>;
            })}</tbody>
          </table></div>}
      </>}
    </Card>

    {adding && <AddItemDialog inventory={inventory} onClose={() => setAdding(false)} onAdded={(record) => setToast({ variant: "ok", title: "Item added", body: `${record.item.name}: ${formatNumber(record.quantity_available)} ${record.item.unit} available to share.` })} />}

    {upload && <InventoryUploadDialog
      kind={upload}
      inventory={inventory}
      onClose={() => setUpload(null)}
      onUploaded={(result, file) => setToast(result.updated
        ? { variant: result.skipped.length ? "warn" : "ok", title: "Inventory updated", body: `${result.updated} item${result.updated === 1 ? "" : "s"} updated from ${file.name}${result.skipped.length ? `, ${result.skipped.length} row${result.skipped.length === 1 ? "" : "s"} skipped` : ""}.` }
        : { variant: "warn", title: "Nothing was updated", body: `No rows in ${file.name} could be applied.` })}
    />}

    {toast && <div className={`manage-toast manage-toast--${toast.variant}`} role={toast.variant === "alert" ? "alert" : "status"}><strong>{toast.title}</strong><span>{toast.body}</span><button aria-label="Dismiss notification" onClick={() => setToast(null)}><X /></button></div>}
  </>;
}

/** Primary action of the split button: pick one catalog item, set its quantity, PATCH (upsert). */
function AddItemDialog({ inventory, onClose, onAdded }: { inventory: InventoryRecord[]; onClose: () => void; onAdded: (record: InventoryRecord) => void }) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const titleId = useId();
  const [itemId, setItemId] = useState<number | "">("");
  const [draft, setDraft] = useState("");
  const [touched, setTouched] = useState(false);
  const catalogQuery = useQuery({ queryKey: ["catalog-items"], queryFn: () => catalogApi.list(accessToken!), enabled: Boolean(accessToken) });
  const tracked = new Set(inventory.map((record) => record.item.id));
  const available = (catalogQuery.data ?? []).filter((item) => !tracked.has(item.id) && item.active !== false).sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  const grouped = [...new Set(available.map((item) => item.category))].map((name) => ({ name, items: available.filter((item) => item.category === name) }));
  const selected = available.find((item) => item.id === itemId);
  const check = parseQuantity(draft);

  const mutation = useMutation({
    mutationFn: () => inventoryApi.update(accessToken!, Number(itemId), { quantity_available: check.value! }),
    onSuccess: async (record) => {
      onAdded(record); onClose();
      await Promise.all([queryClient.invalidateQueries({ queryKey: ["inventory"] }), queryClient.invalidateQueries({ queryKey: ["incoming-requests"] })]);
    },
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !mutation.isPending) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mutation.isPending, onClose]);

  const submit = () => { setTouched(true); if (selected && !check.error) mutation.mutate(); };

  return <div className="manage-dialog-scrim" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !mutation.isPending) onClose(); }}>
    <section className="manage-dialog upload-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <header><div><h2 id={titleId}>Add an item</h2><p>Pick from the catalog. Each item comes with its own unit.</p></div><button className="icon-button" aria-label="Close" onClick={onClose} disabled={mutation.isPending}><X aria-hidden="true" /></button></header>
      <form className="upload-dialog__body add-item-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <div className="field">
          <label htmlFor={`${titleId}-item`}>Item</label>
          <select id={`${titleId}-item`} autoFocus value={itemId} onChange={(event) => setItemId(event.target.value ? Number(event.target.value) : "")} disabled={catalogQuery.isPending || mutation.isPending} aria-invalid={touched && !selected}>
            <option value="">{catalogQuery.isPending ? "Loading catalog…" : available.length ? "Choose an item" : "You already track every catalog item"}</option>
            {grouped.map((group) => <optgroup key={group.name} label={group.name}>{group.items.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.unit})</option>)}</optgroup>)}
          </select>
          {touched && !selected ? <span className="field__error">Choose an item.</span> : <span className="field__helper">Not in the list? Ask your Synqra admin to add it to the catalog.</span>}
        </div>
        <div className="field">
          <label htmlFor={`${titleId}-qty`}>Quantity available to share</label>
          <span className={`inventory-edit__field inventory-edit__field--lg ${touched && check.error ? "has-error" : ""}`}>
            <input id={`${titleId}-qty`} inputMode="numeric" placeholder="0" value={draft} onChange={(event) => setDraft(event.target.value)} disabled={mutation.isPending} aria-invalid={touched && Boolean(check.error)} />
            <span>{selected?.unit ?? "units"}</span>
          </span>
          {touched && check.error ? <span className="field__error">{check.error}</span> : <span className="field__helper">The unit is set by the catalog.</span>}
        </div>
        {mutation.isError && <div className="upload-result upload-result--alert" role="alert"><X aria-hidden="true" /><div><strong>Couldn't add this item</strong><span>{mutation.error instanceof ApiError ? mutation.error.detail : "Please try again."}</span></div></div>}
        <button type="submit" hidden />
      </form>
      <footer className="upload-dialog__footer"><Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>Cancel</Button><Button onClick={submit} loading={mutation.isPending}>Add to inventory</Button></footer>
    </section>
  </div>;
}
