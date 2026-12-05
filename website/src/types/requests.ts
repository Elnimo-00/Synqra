import type { CatalogItem } from "./catalog";

export type RequestUrgency = "NORMAL" | "SOS";
export type RequestStatus = "OPEN" | "ACCEPTED" | "CANCELLED" | "COMPLETED";
export type TargetStatus = "PENDING" | "ACCEPTED" | "REJECTED" | "CLOSED";

export interface HospitalSummary {
  id: string;
  name: string;
  latitude?: number;
  longitude?: number;
}

export interface CreateSupplyRequest {
  item_id: number;
  original_request_text?: string;
  quantity: number;
  urgency: RequestUrgency;
  needed_by?: string;
  notes?: string;
}

export interface SupplyRequest {
  id: number;
  requesting_hospital?: HospitalSummary;
  item?: Pick<CatalogItem, "id" | "name" | "unit">;
  item_name?: string;
  quantity: number;
  unit?: string;
  urgency: RequestUrgency;
  needed_by: string | null;
  status: RequestStatus;
  matched_hospitals?: number;
  accepted_by?: HospitalSummary | null;
  created_at: string;
}

export interface IncomingRequest {
  request_id: number;
  requesting_hospital: HospitalSummary;
  item: CatalogItem;
  quantity: number;
  urgency: RequestUrgency;
  needed_by: string | null;
  notes: string | null;
  distance_km: number;
  my_available_quantity: number;
  target_status: TargetStatus;
  created_at: string;
}

export interface AcceptIncomingResponse {
  request_id: number;
  status: "ACCEPTED";
  accepted_by_hospital_id: string;
  remaining_inventory: number;
}

export interface RejectIncomingResponse { request_id: number; target_status: "REJECTED"; }
