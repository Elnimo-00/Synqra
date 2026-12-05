// Mirrors backend-api/API.md (MVP contract).
export type Role = "requester" | "inventory_manager" | "admin";

export type User = { id: number; name: string; role: Role; hospital_id: string | null };

export type Item = { id: number; name: string; category: string; unit: string };

export type Hospital = { id: string; name: string; address: string | null; latitude: number; longitude: number };

export type InventoryRow = { id: number; item: Item; quantity_available: number; updated_at: string };

export type RequestStatus = "OPEN" | "ACCEPTED" | "CANCELLED" | "COMPLETED";
export type TargetStatus = "PENDING" | "ACCEPTED" | "REJECTED" | "CLOSED";
export type Urgency = "NORMAL" | "SOS";

export type MyRequest = {
  id: number;
  item_name: string;
  quantity: number;
  unit: string;
  urgency: Urgency;
  needed_by: string | null;
  status: RequestStatus;
  accepted_by: { id: string; name: string } | null;
  matched_hospitals: number;
  created_at: string;
};

export type NewRequest = {
  item_id: number;
  quantity: number;
  urgency: Urgency;
  original_request_text?: string;
  needed_by?: string;
  notes?: string;
};

export type CreatedRequest = {
  id: number;
  item: { id: number; name: string; unit: string };
  quantity: number;
  status: RequestStatus;
  matched_hospitals: number;
};

export type IncomingRequest = {
  request_id: number;
  requesting_hospital: { id: string; name: string; latitude: number; longitude: number };
  item: Item;
  quantity: number;
  urgency: Urgency;
  needed_by: string | null;
  notes: string | null;
  distance_km: number | null;
  my_available_quantity: number;
  target_status: TargetStatus;
  created_at: string;
};

export type UploadResult = { updated: number; skipped: { line: number; reason: string }[] };
