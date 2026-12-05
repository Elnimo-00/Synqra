import type { InventoryRecord, InventoryUploadResult, UpdateInventoryRequest } from "../types/inventory";
import { apiRequest } from "./client";

export const inventoryApi = {
  list: (token: string) => apiRequest<InventoryRecord[]>("/api/v1/inventory", { token }),
  /** Upsert: also used to add an item the hospital doesn't track yet. */
  update: (token: string, itemId: number, payload: UpdateInventoryRequest) =>
    apiRequest<InventoryRecord>(`/api/v1/inventory/${itemId}`, { method: "PATCH", token, body: payload }),
  /**
   * Bulk update from a file. Multipart field `file`. Don't set Content-Type:
   * the browser adds the multipart boundary (apiRequest skips it for FormData).
   */
  upload: (token: string, file: File) => {
    const form = new FormData();
    form.append("file", file, file.name);
    return apiRequest<InventoryUploadResult>("/api/v1/inventory/upload", { method: "POST", token, body: form });
  },
};
