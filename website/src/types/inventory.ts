import type { CatalogItem } from "./catalog";

export interface InventoryRecord {
  id: number;
  item: CatalogItem;
  quantity_available: number;
  updated_at: string;
}

export interface UpdateInventoryRequest { quantity_available: number; }

/** POST /api/v1/inventory/upload → 200 */
export interface InventoryUploadSkippedRow { line: number; reason: string; }
export interface InventoryUploadResult { updated: number; skipped: InventoryUploadSkippedRow[]; }
export type InventoryUploadKind = "csv" | "pdf";
