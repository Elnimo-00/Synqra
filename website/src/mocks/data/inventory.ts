import type { InventoryRecord } from "../../types/inventory";
import { mockItems } from "./items";
const seed = [[1, 20], [2, 12], [3, 900], [4, 120], [5, 25], [6, 300], [7, 0], [8, 0], [9, 140], [11, 36], [13, 6]] as const;

export const mockInventory: InventoryRecord[] = seed.map(([itemId, quantity], index) => ({
  id: 21 + index,
  item: mockItems.find((item) => item.id === itemId)!,
  quantity_available: quantity,
  updated_at: "2026-12-05T18:00:00Z",
}));
