import { Package } from "lucide-react";
import type { InventoryRecord } from "../../types/inventory";
import { Card } from "../ui/Card";
export function InventoryCard({ record }: { record: InventoryRecord }) {
  return <Card className="inventory-card"><div className="inventory-card__image"><Package aria-hidden="true" /></div><h3>{record.item.name}</h3><p>{record.item.category} · {record.item.unit}</p><strong>{record.quantity_available.toLocaleString()} <small>{record.item.unit} available</small></strong><time dateTime={record.updated_at}>Updated {new Date(record.updated_at).toLocaleString()}</time></Card>;
}
