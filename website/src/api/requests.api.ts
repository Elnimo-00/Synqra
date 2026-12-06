import type { CreateSupplyRequest, SupplyRequest } from "../types/requests";
import { apiRequest } from "./client";

function normalizeRequest(value: SupplyRequest): SupplyRequest {
  return { ...value, needed_by: value.needed_by ?? null };
}

export const requestsApi = {
  create: async (token: string, payload: CreateSupplyRequest) => normalizeRequest(await apiRequest<SupplyRequest>("/api/v1/requests", { method: "POST", token, body: payload })),
  mine: async (token: string) => (await apiRequest<SupplyRequest[]>("/api/v1/requests/mine", { token })).map(normalizeRequest),
  detail: async (token: string, id: number) => normalizeRequest(await apiRequest<SupplyRequest>(`/api/v1/requests/${id}`, { token })),
  cancel: async (token: string, id: number) => normalizeRequest(await apiRequest<SupplyRequest>(`/api/v1/requests/${id}/cancel`, { method: "POST", token })),
};
