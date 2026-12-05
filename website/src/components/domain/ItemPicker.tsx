import type { CatalogItem } from "../../types/catalog";
export function ItemPicker({ items, value, onChange, label = "Catalog item" }: { items: CatalogItem[]; value?: number; onChange: (itemId: number) => void; label?: string }) {
  return <label className="field"><span>{label}</span><select value={value ?? ""} onChange={(event) => onChange(Number(event.target.value))}><option value="" disabled>Select one item</option>{items.filter((item) => item.active !== false).map((item) => <option key={item.id} value={item.id}>{item.name} · {item.unit}</option>)}</select></label>;
}
